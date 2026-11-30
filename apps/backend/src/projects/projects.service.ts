import { BadRequestException, Injectable, Logger, OnModuleInit } from "@nestjs/common";
import * as fs from "fs";
import * as path from "path";
import { AuthService } from "../auth/auth.service";
import { ServicesService } from "../services/services.service";
import {
  PROJECT_STATUSES,
  ModuleFile,
  Project,
  ProjectInput,
  ProjectModule,
  ProjectStatus,
} from "./project.interface";
import { randomUUID } from "crypto";

const DB_FILE = path.join(process.cwd(), "projects.json");

// Los adjuntos van al disco, no a projects.json: ese archivo se reescribe entero en
// cada guardado y meter archivos dentro lo volveria lento y fragil.
const UPLOADS_DIR = path.join(process.cwd(), "uploads");

// Tope por archivo. El mismo numero esta en el interceptor del controlador, que es
// quien corta la subida antes de llenar la memoria; aqui se repite como ultima red.
export const MAX_FILE_SIZE = 10 * 1024 * 1024;

// Tipos que el navegador puede mostrar sin riesgo de ejecutar nada en el dominio de
// la app. Fuera quedan a proposito image/svg+xml (un SVG admite <script>) y cualquier
// cosa de texto enriquecido o HTML: esos se siguen descargando.
const MIMES_VISUALIZABLES = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/avif",
  "image/bmp",
  "application/pdf",
  "text/plain",
]);

export function esVisualizable(mime: string): boolean {
  return MIMES_VISUALIZABLES.has(mime);
}

// Lo que se recibe de multer. Se declara a mano para no depender de @types/multer.
export interface ArchivoSubido {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

// Tope del .env de un proyecto. Un archivo de verdad no se acerca, pero projects.json
// se reescribe completo en cada guardado y un pegado accidental lo dejaria inmanejable.
const MAX_ENV_LENGTH = 20000;

// Los siete modulos con los que nace todo proyecto nuevo.
const DEFAULT_MODULE_NAMES = [
  "Levantamiento de requerimientos",
  "Diseno",
  "Desarrollo",
  "Pruebas",
  "Documentacion",
  "Despliegue",
  "Capacitacion",
];

function defaultModules(): ProjectModule[] {
  return DEFAULT_MODULE_NAMES.map((name, index) => ({
    id: index + 1,
    name,
    done: false,
    assignedTo: [],
    files: [],
  }));
}

function progressFromModules(modules: ProjectModule[]): number {
  if (modules.length === 0) return 0;
  const hechos = modules.filter((m) => m.done).length;
  return Math.round((hechos / modules.length) * 100);
}

@Injectable()
export class ProjectsService implements OnModuleInit {
  private readonly logger = new Logger("ProjectsService");
  private projects: Project[] = [];
  private lastMtimeMs = 0;

  constructor(
    private readonly services: ServicesService,
    private readonly auth: AuthService,
  ) {}

  onModuleInit() {
    this.load();
  }

  private load() {
    this.lastMtimeMs = this.fileMtimeMs();
    if (!fs.existsSync(DB_FILE)) {
      this.projects = [];
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
    } catch (e: any) {
      this.startEmptyAfterBackup("projects.json ilegible (" + e.message + ")");
      return;
    }
    if (!Array.isArray(parsed)) {
      this.startEmptyAfterBackup("projects.json no contiene un arreglo");
      return;
    }
    // Los proyectos guardados antes de que existieran los adjuntos no traen "files".
    // Se normaliza al cargar para que el resto del codigo no tenga que preguntarlo.
    this.projects = (parsed as Project[]).map((p) => ({
      ...p,
      modules: (p.modules ?? []).map((m) => ({ ...m, files: m.files ?? [] })),
    }));
  }

  // Un archivo que no se puede leer se aparta antes de arrancar vacio. Sin esto, la
  // primera escritura posterior sobreescribiria con [] el unico almacen de datos.
  private startEmptyAfterBackup(motivo: string) {
    const backup = DB_FILE + ".corrupto-" + Date.now();
    let guardado = false;
    try {
      fs.renameSync(DB_FILE, backup);
      guardado = true;
    } catch (e: any) {
      this.logger.error("No se pudo respaldar projects.json: " + e.message);
    }
    this.logger.error(
      motivo +
        (guardado ? ", se respaldo en " + path.basename(backup) : ", sin respaldo") +
        " y se arranca con la lista vacia",
    );
    this.projects = [];
    this.lastMtimeMs = this.fileMtimeMs();
  }

  private fileMtimeMs(): number {
    try {
      return fs.statSync(DB_FILE).mtimeMs;
    } catch {
      return 0;
    }
  }

  // Varios procesos pueden compartir el mismo projects.json (un nest start:dev junto al
  // backend de produccion, por ejemplo). Cada save reescribe el archivo completo, asi que
  // se relee antes de escribir si el disco cambio, para no borrar lo que escribio el otro.
  private reloadIfChangedOnDisk() {
    if (this.fileMtimeMs() !== this.lastMtimeMs) {
      this.load();
    }
  }

  private write() {
    fs.writeFileSync(DB_FILE, JSON.stringify(this.projects, null, 2));
    this.lastMtimeMs = this.fileMtimeMs();
  }

  // Deja memoria y disco de acuerdo: si la escritura falla, la lista vuelve a su estado previo.
  private commit(previous: Project[]) {
    try {
      this.write();
    } catch (e: any) {
      this.projects = previous;
      this.logger.error("No se pudo guardar projects.json: " + e.message);
      throw e;
    }
  }

  getAll(): Project[] {
    return this.projects;
  }

  getOne(id: number): Project | null {
    return this.projects.find((p) => p.id === id) ?? null;
  }

  add(input: ProjectInput): Project {
    this.reloadIfChangedOnDisk();
    const modules =
      input.modules === undefined ? defaultModules() : this.cleanModules(input.modules, []);
    const project: Project = {
      id: this.nextId(),
      name: this.cleanName(input.name),
      description: this.cleanDescription(input.description),
      env: this.cleanEnv(input.env),
      serviceIds: this.cleanServiceIds(input.serviceIds),
      assignedTo: this.cleanAssignedTo(input.assignedTo),
      status: input.status === undefined ? "iniciado" : this.cleanStatus(input.status),
      startDate: this.cleanDate(input.startDate),
      endDate: this.cleanDate(input.endDate),
      modules,
      progress: progressFromModules(modules),
      createdAt: new Date().toISOString(),
    };
    this.assertRangoDeFechas(project.startDate, project.endDate);
    const previous = this.projects;
    this.projects = [...previous, project];
    this.commit(previous);
    return project;
  }

  update(id: number, input: ProjectInput): Project | null {
    this.reloadIfChangedOnDisk();
    const index = this.projects.findIndex((p) => p.id === id);
    if (index === -1) return null;

    // Se valida todo antes de construir nada, para que un campo invalido
    // no deje el proyecto a medio cambiar.
    const changes: Partial<Project> = {};
    if (input.name !== undefined) changes.name = this.cleanName(input.name);
    if (input.description !== undefined) changes.description = this.cleanDescription(input.description);
    if (input.env !== undefined) changes.env = this.cleanEnv(input.env);
    if (input.serviceIds !== undefined) changes.serviceIds = this.cleanServiceIds(input.serviceIds);
    if (input.assignedTo !== undefined) changes.assignedTo = this.cleanAssignedTo(input.assignedTo);
    if (input.status !== undefined) changes.status = this.cleanStatus(input.status);
    if (input.startDate !== undefined) changes.startDate = this.cleanDate(input.startDate);
    if (input.endDate !== undefined) changes.endDate = this.cleanDate(input.endDate);
    // El progreso no se toca directamente: solo se mueve cuando cambian los modulos.
    if (input.modules !== undefined) {
      // Los adjuntos no viajan en el cuerpo: se arrastran de los modulos actuales.
      changes.modules = this.cleanModules(input.modules, this.projects[index].modules ?? []);
      changes.progress = progressFromModules(changes.modules);
    }

    // El spread parte del proyecto actual, asi que un id o un createdAt enviados
    // en el cuerpo no tienen por donde entrar.
    const updated: Project = { ...this.projects[index], ...changes };
    // El rango se comprueba sobre el resultado final: al enviar solo una de las dos
    // fechas, la otra es la que ya tenia guardada el proyecto.
    this.assertRangoDeFechas(updated.startDate, updated.endDate);
    const previous = this.projects;
    this.projects = previous.map((p, i) => (i === index ? updated : p));
    this.commit(previous);
    return updated;
  }

  remove(id: number): boolean {
    this.reloadIfChangedOnDisk();
    const previous = this.projects;
    const filtered = previous.filter((p) => p.id !== id);
    if (filtered.length === previous.length) return false;
    this.projects = filtered;
    this.commit(previous);
    // Los adjuntos se borran despues de que el guardado haya ido bien: si se
    // borraran antes y la escritura fallara, el proyecto seguiria listando
    // archivos que ya no existen.
    try {
      fs.rmSync(path.join(UPLOADS_DIR, String(id)), { recursive: true, force: true });
    } catch (e: any) {
      this.logger.error("No se pudieron borrar los adjuntos del proyecto " + id + ": " + e.message);
    }
    return true;
  }

  // --- Adjuntos de los modulos ---

  addFile(projectId: number, moduleId: number, archivo: ArchivoSubido): Project | null {
    this.reloadIfChangedOnDisk();
    const index = this.projects.findIndex((p) => p.id === projectId);
    if (index === -1) return null;
    const project = this.projects[index];
    const modIndex = (project.modules ?? []).findIndex((m) => m.id === moduleId);
    if (modIndex === -1) return null;

    if (!archivo || !archivo.buffer) {
      throw new BadRequestException("No llego ningun archivo");
    }
    if (archivo.size > MAX_FILE_SIZE) {
      throw new BadRequestException("El archivo supera los 10 MB");
    }

    const meta: ModuleFile = {
      id: randomUUID(),
      name: this.cleanFileName(archivo.originalname),
      size: archivo.size,
      mime: typeof archivo.mimetype === "string" && archivo.mimetype !== ""
        ? archivo.mimetype
        : "application/octet-stream",
      uploadedAt: new Date().toISOString(),
    };

    const carpeta = path.join(UPLOADS_DIR, String(projectId));
    const destino = path.join(carpeta, meta.id);
    fs.mkdirSync(carpeta, { recursive: true });
    // Primero el archivo, despues la ficha: al reves, un fallo de escritura dejaria
    // un adjunto en la lista que no se puede descargar.
    fs.writeFileSync(destino, archivo.buffer);

    const modules = project.modules.map((m, i) =>
      i === modIndex ? { ...m, files: [...(m.files ?? []), meta] } : m,
    );
    const updated: Project = { ...project, modules };
    const previous = this.projects;
    this.projects = previous.map((p, i) => (i === index ? updated : p));
    try {
      this.commit(previous);
    } catch (e) {
      // commit ya devolvio la lista a su estado anterior; falta retirar el archivo
      // que acaba de quedar huerfano en disco.
      try {
        fs.rmSync(destino, { force: true });
      } catch {
        /* se registra abajo con el error original */
      }
      throw e;
    }
    return updated;
  }

  /** Devuelve la ficha y la ruta en disco, o null si no existe. */
  findFile(projectId: number, moduleId: number, fileId: string): { meta: ModuleFile; ruta: string } | null {
    this.reloadIfChangedOnDisk();
    const project = this.projects.find((p) => p.id === projectId);
    const modulo = (project?.modules ?? []).find((m) => m.id === moduleId);
    const meta = (modulo?.files ?? []).find((f) => f.id === fileId);
    if (!meta) return null;
    // La ruta se arma con el id guardado, no con lo que llego por la URL, asi que
    // no hay forma de salirse de uploads/ con un "..".
    const ruta = path.join(UPLOADS_DIR, String(projectId), meta.id);
    if (!fs.existsSync(ruta)) return null;
    return { meta, ruta };
  }

  removeFile(projectId: number, moduleId: number, fileId: string): Project | null {
    this.reloadIfChangedOnDisk();
    const index = this.projects.findIndex((p) => p.id === projectId);
    if (index === -1) return null;
    const project = this.projects[index];
    const modIndex = (project.modules ?? []).findIndex((m) => m.id === moduleId);
    if (modIndex === -1) return null;
    const existe = (project.modules[modIndex].files ?? []).some((f) => f.id === fileId);
    if (!existe) return null;

    const modules = project.modules.map((m, i) =>
      i === modIndex ? { ...m, files: (m.files ?? []).filter((f) => f.id !== fileId) } : m,
    );
    const updated: Project = { ...project, modules };
    const previous = this.projects;
    this.projects = previous.map((p, i) => (i === index ? updated : p));
    this.commit(previous);

    try {
      fs.rmSync(path.join(UPLOADS_DIR, String(projectId), fileId), { force: true });
    } catch (e: any) {
      // El adjunto ya no figura en el proyecto; un archivo suelto en disco no
      // justifica devolver un error al usuario.
      this.logger.error("No se pudo borrar el archivo " + fileId + ": " + e.message);
    }
    return updated;
  }

  // El nombre solo se usa para mostrarlo y para la descarga. Se limpia de separadores
  // y caracteres de control para que no pueda interpretarse como una ruta ni romper
  // la cabecera Content-Disposition.
  private cleanFileName(value: unknown): string {
    const bruto = typeof value === "string" ? value : "";
    const limpio = path
      .basename(bruto)
      .replace(/[\x00-\x1f\x7f"\\]/g, "")
      .trim();
    return limpio === "" ? "archivo" : limpio.slice(0, 120);
  }

  private nextId(): number {
    let id = Date.now();
    while (this.projects.some((p) => p.id === id)) id++;
    return id;
  }

  private cleanName(value: unknown): string {
    const name = typeof value === "string" ? value.trim() : "";
    if (name === "") {
      throw new BadRequestException("El nombre del proyecto es obligatorio");
    }
    return name;
  }

  private cleanDescription(value: unknown): string | null {
    if (typeof value !== "string") return null;
    const description = value.trim();
    return description === "" ? null : description;
  }

  // El .env se guarda tal cual se pega, con dos salvedades: los finales de linea se
  // normalizan a LF para que no dependa del sistema de quien lo copio, y el tamano se
  // limita. Ni se valida la sintaxis ni se parsea: aqui solo se archiva el texto.
  private cleanEnv(value: unknown): string | null {
    if (typeof value !== "string") return null;
    const env = value.replace(/\r\n?/g, "\n").trim();
    if (env === "") return null;
    if (env.length > MAX_ENV_LENGTH) {
      throw new BadRequestException(
        "El .env no puede pasar de " + MAX_ENV_LENGTH + " caracteres",
      );
    }
    return env;
  }

  private cleanDate(value: unknown): string | null {
    if (value === undefined || value === null || value === "") return null;
    const texto = typeof value === "string" ? value.trim() : "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(texto)) {
      throw new BadRequestException("La fecha debe venir como AAAA-MM-DD");
    }
    // Date admite un 31 de febrero y lo corre al 3 de marzo; comparar la vuelta
    // atras es lo que descarta las fechas que no existen en el calendario.
    const fecha = new Date(texto + "T00:00:00Z");
    if (Number.isNaN(fecha.getTime()) || fecha.toISOString().slice(0, 10) !== texto) {
      throw new BadRequestException("La fecha no existe en el calendario");
    }
    return texto;
  }

  // En AAAA-MM-DD el orden alfabetico es el cronologico, no hace falta parsear.
  private assertRangoDeFechas(startDate: string | null, endDate: string | null) {
    if (startDate && endDate && endDate < startDate) {
      throw new BadRequestException(
        "La fecha de finalizacion no puede ser anterior a la de inicio",
      );
    }
  }

  private cleanStatus(value: unknown): ProjectStatus {
    if (!PROJECT_STATUSES.includes(value as ProjectStatus)) {
      throw new BadRequestException("Estado de proyecto invalido");
    }
    return value as ProjectStatus;
  }

  // El id sale de la posicion en la lista, asi no hay forma de que lleguen repetidos
  // ni de que un id inventado por el cliente pise a otro modulo.
  private cleanModules(value: unknown, actuales: ProjectModule[]): ProjectModule[] {
    if (!Array.isArray(value)) {
      throw new BadRequestException("Los modulos deben venir en una lista");
    }
    return value.map((item, index) => {
      const raw = (item ?? {}) as { name?: unknown; done?: unknown; assignedTo?: unknown };
      const name = typeof raw.name === "string" ? raw.name.trim() : "";
      if (name === "") {
        throw new BadRequestException("Cada modulo necesita un nombre");
      }
      return {
        id: index + 1,
        name,
        done: raw.done === true,
        assignedTo: this.cleanModuleAssignees(raw.assignedTo),
        // Por posicion, que es como se identifican los modulos aqui: el modulo 3
        // sigue siendo el tercero de la lista. Reordenar los modulos mueve los
        // adjuntos con la posicion, no con el nombre.
        files: actuales[index]?.files ?? [],
      };
    });
  }

  // Misma politica que cleanServiceIds: lo que no corresponde a un usuario conocido
  // se descarta en silencio, para que quitar a alguien de la plantilla no bloquee
  // el guardado de todos los proyectos donde estaba asignado.
  private cleanModuleAssignees(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    const conocidos = new Set(this.auth.listUsers().map((u) => u.username));
    const vistos = new Set<string>();
    for (const item of value) {
      const username = typeof item === "string" ? item.trim() : "";
      if (conocidos.has(username)) vistos.add(username);
    }
    return [...vistos];
  }

  private cleanAssignedTo(value: unknown): string {
    const username = typeof value === "string" ? value.trim() : "";
    const exists = this.auth.listUsers().some((u) => u.username === username);
    if (!exists) {
      throw new BadRequestException("Responsable no encontrado");
    }
    return username;
  }

  private cleanServiceIds(value: unknown): number[] {
    if (!Array.isArray(value)) return [];
    const valid = new Set(this.services.getAll().map((s) => s.id));
    return value
      .map((id) => Number(id))
      .filter((id) => Number.isFinite(id) && valid.has(id));
  }
}
