export type ProjectStatus = "iniciado" | "en_curso" | "en_pausa";

export const PROJECT_STATUSES: ProjectStatus[] = ["iniciado", "en_curso", "en_pausa"];

// Un archivo adjunto a un modulo. El contenido vive en disco, en uploads/; aqui
// solo queda la ficha. El id es el nombre del archivo guardado: se genera en el
// servidor, de modo que lo que mande el cliente nunca forma parte de una ruta.
export interface ModuleFile {
  id: string;
  // Nombre original, el que ve y descarga el usuario.
  name: string;
  size: number;
  mime: string;
  uploadedAt: string;
}

export interface ProjectModule {
  id: number;
  name: string;
  done: boolean;
  // Usuarios responsables del modulo. Vacio = sin asignar; admite varios.
  assignedTo: string[];
  // Adjuntos del modulo. Los administra el backend: no se aceptan desde el cuerpo
  // de un PATCH, se conservan solos al guardar el resto del modulo.
  files: ModuleFile[];
}

export interface Project {
  id: number;
  name: string;
  description: string | null;
  // Contenido del .env del proyecto, tal cual se pego. null = sin registrar.
  env: string | null;
  serviceIds: number[];
  assignedTo: string;
  status: ProjectStatus;
  // Fechas de calendario en AAAA-MM-DD, sin hora ni zona horaria. null = sin fijar.
  startDate: string | null;
  endDate: string | null;
  modules: ProjectModule[];
  // Derivado de los modulos marcados; no se recibe del cliente.
  progress: number;
  createdAt: string;
}

export interface ProjectInput {
  name?: unknown;
  description?: unknown;
  env?: unknown;
  serviceIds?: unknown;
  assignedTo?: unknown;
  status?: unknown;
  startDate?: unknown;
  endDate?: unknown;
  modules?: unknown;
  // Se acepta en el cuerpo por compatibilidad, pero se ignora: el progreso
  // sale de los modulos.
  progress?: unknown;
}
