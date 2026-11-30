'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import {
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  Circle,
  Clock,
  Copy,
  Eye,
  EyeOff,
  Download,
  FolderKanban,
  Loader2,
  Paperclip,
  ExternalLink,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  AssignableUser,
  ModuleFile,
  Project,
  ProjectInput,
  ProjectModule,
} from '../../../hooks/useProjects';
import ProjectForm from '../../../components/ProjectForm';
import { esImagen, esVisualizable, formatTamano } from '../../../hooks/useProjects';
import {
  STATUS_CLASS,
  STATUS_LABEL,
  formatFecha,
  progressBarClass,
  progressOf,
  progressTextClass,
} from '../../../hooks/useProjects';
import type { MonitorService } from '../../../hooks/useMonitor';

const API = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

// El mismo tope que aplica el backend. Comprobarlo aqui evita subir 40 MB por la red
// para que el servidor los rechace al final.
const MAX_ARCHIVO = 10 * 1024 * 1024;

function getToken() {
  try {
    return localStorage.getItem('monitor_token');
  } catch {
    return null;
  }
}

// Las claves quedan a la vista y los valores tapados hasta que se pidan: esta pantalla
// se abre a menudo en reunion o compartiendo escritorio. No es un control de acceso,
// solo evita que las credenciales se lean de reojo.
function ocultarValores(env: string) {
  return env
    .split('\n')
    .map(linea => {
      // Los comentarios y las lineas en blanco se dejan como estan: no guardan nada.
      if (linea.trim() === '' || linea.trimStart().startsWith('#')) return linea;
      const corte = linea.indexOf('=');
      // Una linea sin "=" tambien se tapa entera. Antes se mostraba tal cual, de
      // modo que una clave pegada a secas quedaba a la vista justo cuando el boton
      // decia que los valores estaban ocultos.
      if (corte === -1) return '*'.repeat(Math.min(linea.trim().length, 12));
      const largo = Math.min(linea.length - corte - 1, 12);
      return linea.slice(0, corte + 1) + '*'.repeat(largo);
    })
    .join('\n');
}

function fecha(iso: string) {
  return new Date(iso).toLocaleString('es-DO', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function ProjectDetail() {
  const { id } = useParams();
  const router = useRouter();
  const [project, setProject] = useState<Project | null>(null);
  const [services, setServices] = useState<MonitorService[]>([]);
  const [users, setUsers] = useState<AssignableUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [noExiste, setNoExiste] = useState(false);
  const [errorCarga, setErrorCarga] = useState('');
  const [verEnv, setVerEnv] = useState(false);
  const [copiado, setCopiado] = useState(false);
  // Id del modulo que se esta guardando, para marcar esa fila y bloquear el resto
  // mientras tanto: dos PATCH a la vez se pisarian, porque cada uno manda la lista
  // entera de modulos y el ultimo en llegar gana.
  const [guardando, setGuardando] = useState<number | null>(null);
  const [errorModulo, setErrorModulo] = useState('');
  // Modulo cuyo panel de adjuntos esta desplegado, y modulo cuya subida esta en curso.
  const [adjuntosAbiertos, setAdjuntosAbiertos] = useState<number | null>(null);
  // Modulo cuyo selector de responsables esta desplegado. Solo uno a la vez.
  const [asignacionAbierta, setAsignacionAbierta] = useState<number | null>(null);
  // El panel de servicios guarda al vuelo y tiene su propio aviso de error: vive
  // en otra columna y no debe robarle el mensaje a los modulos.
  const [guardandoServicios, setGuardandoServicios] = useState(false);
  const [errorServicios, setErrorServicios] = useState('');
  // Solo para que el boton Actualizar se vea trabajar: la recarga en si ya existia,
  // pero sin senal en pantalla parecia que el boton no hacia nada.
  const [refrescando, setRefrescando] = useState(false);
  // El panel de edicion se abre aqui mismo, sobre la ficha: antes navegaba al
  // listado y el fondo dejaba de ser el proyecto que se estaba editando.
  const [editando, setEditando] = useState(false);
  const [subiendo, setSubiendo] = useState<number | null>(null);
  const [borrandoArchivo, setBorrandoArchivo] = useState<string | null>(null);
  // Archivo que se esta viendo en grande, con el modulo del que cuelga: hace falta
  // para armar la URL de la vista previa.
  const [vistaPrevia, setVistaPrevia] = useState<{ moduloId: number; archivo: ModuleFile } | null>(
    null,
  );
  // En un ref ademas del estado: el intervalo de refresco lo consulta sin que haga
  // falta recrearlo en cada cambio.
  const guardandoRef = useRef(false);

  const cargar = useCallback(async () => {
    // Un refresco a mitad de un guardado traeria el estado anterior del modulo y
    // la fila volveria a verse sin marcar hasta el siguiente ciclo.
    if (guardandoRef.current) return;
    const token = getToken();
    if (!token) {
      router.push('/login');
      return;
    }
    const cabeceras = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token };

    // El proyecto se pide por separado de los servicios y los usuarios. Antes iban en
    // un solo Promise.all con un unico catch, de modo que cualquier tropiezo -una
    // peticion cortada al navegar, el backend ocupado un instante- terminaba diciendo
    // "Proyecto no encontrado" aunque el proyecto estuviera perfectamente ahi.
    try {
      const res = await fetch(API + '/api/projects/' + id, { headers: cabeceras });
      if (res.status === 401) {
        router.push('/login');
        return;
      }
      if (!res.ok && res.status !== 404) throw new Error('HTTP ' + res.status);
      // El backend responde 200 con cuerpo vacio cuando el id no existe, porque el
      // controlador devuelve null. Sin este rodeo, res.json() lanza un error que no
      // le dice nada al usuario.
      const texto = res.status === 404 ? '' : await res.text();
      if (!texto || texto === 'null') {
        setProject(null);
        setNoExiste(true);
      } else {
        setProject(JSON.parse(texto) as Project);
        // Se limpia en cada carga buena: sin esto, un fallo pasajero dejaba la
        // pantalla en "no encontrado" para siempre, porque el refresco de 10 s
        // recuperaba el proyecto pero nadie bajaba la bandera.
        setNoExiste(false);
      }
      setErrorCarga('');
    } catch {
      // Un corte de red no es un proyecto inexistente. Si ya habia datos en pantalla
      // se quedan, y el refresco de 10 s reintenta solo.
      setErrorCarga('No se pudo contactar el servidor.');
    } finally {
      setLoading(false);
    }

    // Servicios y usuarios son accesorios: la ficha se ve igual sin ellos, asi que su
    // fallo no toca el estado del proyecto.
    const [resServicios, resUsuarios] = await Promise.allSettled([
      fetch(API + '/api/services', { headers: cabeceras }),
      fetch(API + '/api/auth/users', { headers: cabeceras }),
    ]);
    try {
      if (resServicios.status === 'fulfilled' && resServicios.value.ok) {
        setServices(await resServicios.value.json());
      }
      if (resUsuarios.status === 'fulfilled' && resUsuarios.value.ok) {
        setUsers(await resUsuarios.value.json());
      }
    } catch {
      // Respuesta ilegible: se conservan los valores anteriores.
    }
  }, [id, router]);

  useEffect(() => {
    // La carga inicial es justo la sincronizacion con un sistema externo para la
    // que existe useEffect. La regla persigue los setState en cascada, no un fetch
    // cuyo setState ocurre despues del await.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    cargar();
    // Los servicios ligados muestran estado en vivo, asi que se refresca igual que
    // la pantalla de detalle de un servicio.
    const t = setInterval(cargar, 10000);
    return () => clearInterval(t);
  }, [cargar]);

  const nombreUsuario = (username: string) =>
    users.find(u => u.username === username)?.name ?? username;

  // El PATCH, en un solo sitio: lo comparten el marcado de modulos, la asignacion
  // de responsables y los servicios ligados.
  const patchProyecto = async (cambios: object): Promise<Project> => {
    const token = getToken();
    if (!token) {
      router.push('/login');
      throw new Error('sin sesion');
    }
    const res = await fetch(API + '/api/projects/' + id, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify(cambios),
    });
    const texto = await res.text();
    if (!res.ok || !texto || texto === 'null') throw new Error('respuesta invalida');
    return JSON.parse(texto) as Project;
  };

  // Guarda la lista de modulos completa. La usan el marcado y la asignacion de
  // responsables: los dos cambian un modulo, pero el backend reconstruye la lista
  // entera en cada PATCH, asi que siempre se manda todo.
  const guardarModulos = async (nuevos: ProjectModule[], moduloId: number) => {
    if (!project || guardandoRef.current) return;

    const previos = project.modules ?? [];

    guardandoRef.current = true;
    setGuardando(moduloId);
    setErrorModulo('');
    // Se pinta antes de que responda el servidor: marcar una casilla o asignar a
    // alguien tiene que sentirse inmediato. Si falla, se revierte abajo.
    setProject({ ...project, modules: nuevos, progress: progressOf(nuevos) });

    try {
      setProject(await patchProyecto({ modules: nuevos }));
    } catch {
      setProject(p => (p ? { ...p, modules: previos, progress: progressOf(previos) } : p));
      setErrorModulo('No se pudo guardar el cambio. Intenta de nuevo.');
    } finally {
      guardandoRef.current = false;
      setGuardando(null);
    }
  };

  const alternarModulo = (moduloId: number) => {
    if (!project) return;
    const previos = project.modules ?? [];
    return guardarModulos(
      previos.map(m => (m.id === moduloId ? { ...m, done: !m.done } : m)),
      moduloId,
    );
  };

  // Pone o quita a una persona del modulo. Es una lista, no un solo responsable:
  // un modulo puede llevarlo mas de uno.
  const alternarAsignado = (moduloId: number, username: string) => {
    if (!project) return;
    const previos = project.modules ?? [];
    return guardarModulos(
      previos.map(m => {
        if (m.id !== moduloId) return m;
        const actuales = m.assignedTo ?? [];
        return {
          ...m,
          assignedTo: actuales.includes(username)
            ? actuales.filter(u => u !== username)
            : [...actuales, username],
        };
      }),
      moduloId,
    );
  };

  // Escape cierra la vista previa, que es lo que espera cualquiera ante una imagen
  // a pantalla completa.
  useEffect(() => {
    if (!vistaPrevia) return;
    const alTeclear = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setVistaPrevia(null);
    };
    window.addEventListener('keydown', alTeclear);
    return () => window.removeEventListener('keydown', alTeclear);
  }, [vistaPrevia]);

  // Liga o desliga un servicio. El cerrojo es el mismo que usan los modulos: el
  // backend reescribe el proyecto entero en cada PATCH, asi que dos guardados a la
  // vez se pisarian.
  const alternarServicio = async (sid: number) => {
    if (!project || guardandoRef.current) return;

    const previos = project.serviceIds ?? [];
    const nuevos = previos.includes(sid) ? previos.filter(x => x !== sid) : [...previos, sid];

    guardandoRef.current = true;
    setGuardandoServicios(true);
    setErrorServicios('');
    setProject({ ...project, serviceIds: nuevos });

    try {
      setProject(await patchProyecto({ serviceIds: nuevos }));
    } catch {
      setProject(p => (p ? { ...p, serviceIds: previos } : p));
      setErrorServicios('No se pudo guardar. Intenta de nuevo.');
    } finally {
      guardandoRef.current = false;
      setGuardandoServicios(false);
    }
  };

  // Guarda lo que mande el formulario. El cerrojo evita que el refresco de 10 s
  // pise la respuesta del servidor justo despues de guardar.
  const guardarEdicion = async (input: ProjectInput) => {
    guardandoRef.current = true;
    try {
      setProject(await patchProyecto(input));
    } finally {
      guardandoRef.current = false;
    }
  };

  // Escape cierra el selector de responsables, igual que la vista previa.
  useEffect(() => {
    if (asignacionAbierta === null) return;
    const alTeclear = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAsignacionAbierta(null);
    };
    window.addEventListener('keydown', alTeclear);
    return () => window.removeEventListener('keydown', alTeclear);
  }, [asignacionAbierta]);

  const urlArchivo = (moduloId: number, fileId: string, vista = false) =>
    API + '/api/projects/' + id + '/modules/' + moduloId + '/files/' + fileId + (vista ? '/view' : '');

  const subirArchivo = async (moduloId: number, archivo: File) => {
    const token = getToken();
    if (!token) {
      router.push('/login');
      return;
    }
    if (archivo.size > MAX_ARCHIVO) {
      setErrorModulo('El archivo supera los 10 MB.');
      return;
    }

    // Se usa el mismo cerrojo que el marcado: mientras sube, el refresco de cada 10
    // segundos no debe traer una version del proyecto sin el archivo nuevo.
    guardandoRef.current = true;
    setSubiendo(moduloId);
    setErrorModulo('');
    try {
      const datos = new FormData();
      datos.append('file', archivo);
      const res = await fetch(API + '/api/projects/' + id + '/modules/' + moduloId + '/files', {
        method: 'POST',
        // Sin Content-Type a proposito: lo pone el navegador con el separador que
        // necesita multipart, y ponerlo a mano rompe la subida.
        headers: { Authorization: 'Bearer ' + token },
        body: datos,
      });
      if (!res.ok) {
        // El motivo real viene en el cuerpo (Nest manda {message}). Antes se
        // descartaba y la pantalla decia solo "no se pudo", que no deja investigar
        // nada: tamano, tipo, modulo inexistente y disco lleno se veian igual.
        const cuerpo = await res.text().catch(() => '');
        let motivo = '';
        try {
          const json = JSON.parse(cuerpo) as { message?: string | string[] };
          motivo = Array.isArray(json.message) ? json.message.join(', ') : (json.message ?? '');
        } catch {
          motivo = cuerpo.slice(0, 200);
        }
        throw new Error(motivo || 'el servidor respondio ' + res.status);
      }
      setProject((await res.json()) as Project);
    } catch (e) {
      // Un TypeError aqui no es una respuesta de error: es que la peticion no llego
      // a salir o el navegador no pudo leer el archivo (tipico si quedo abierto en
      // Excel y se guardo despues de elegirlo).
      const detalle =
        e instanceof TypeError
          ? 'no se pudo leer el archivo o no hubo conexion con el servidor'
          : e instanceof Error
            ? e.message
            : '';
      setErrorModulo('No se pudo subir el archivo' + (detalle ? ': ' + detalle : '.'));
      console.error('Subida fallida', e);
    } finally {
      guardandoRef.current = false;
      setSubiendo(null);
    }
  };

  const borrarArchivo = async (moduloId: number, fileId: string) => {
    const token = getToken();
    if (!token) {
      router.push('/login');
      return;
    }
    guardandoRef.current = true;
    setBorrandoArchivo(fileId);
    setErrorModulo('');
    try {
      const res = await fetch(
        API + '/api/projects/' + id + '/modules/' + moduloId + '/files/' + fileId,
        { method: 'DELETE', headers: { Authorization: 'Bearer ' + token } },
      );
      if (!res.ok) throw new Error('borrado fallido');
      setProject((await res.json()) as Project);
    } catch {
      setErrorModulo('No se pudo borrar el archivo.');
    } finally {
      guardandoRef.current = false;
      setBorrandoArchivo(null);
    }
  };

  const copiarEnv = async (env: string) => {
    try {
      await navigator.clipboard.writeText(env);
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2000);
    } catch {
      // Sin permiso de portapapeles (o sin HTTPS) no hay nada que avisar: el .env
      // esta a la vista y se puede seleccionar a mano.
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-950 flex items-center justify-center">
        <div className="text-gray-400 flex items-center gap-3">
          <Clock className="w-5 h-5 animate-spin" /> Cargando...
        </div>
      </div>
    );
  }

  // Dos pantallas distintas para dos cosas distintas: el proyecto no existe, o no se
  // pudo hablar con el servidor. Antes las dos decian lo mismo y mandaban al panel.
  if (noExiste) {
    return (
      <div className="min-h-screen bg-gray-950 flex flex-col items-center justify-center gap-4">
        <p className="text-gray-400">Proyecto no encontrado</p>
        <button
          onClick={() => router.push('/?tab=projects')}
          className="bg-gray-700 hover:bg-gray-600 text-white px-4 py-2 rounded-lg text-sm transition"
        >
          Volver al panel
        </button>
      </div>
    );
  }

  if (!project) {
    return (
      <div className="min-h-screen bg-gray-950 flex flex-col items-center justify-center gap-4">
        <p className="text-gray-400">{errorCarga || 'No se pudo cargar el proyecto.'}</p>
        <div className="flex gap-2">
          <button
            onClick={() => {
              setLoading(true);
              cargar();
            }}
            className="bg-blue-600 hover:bg-blue-500 text-white px-4 py-2 rounded-lg text-sm transition"
          >
            Reintentar
          </button>
          <button
            onClick={() => router.push('/?tab=projects')}
            className="bg-gray-700 hover:bg-gray-600 text-white px-4 py-2 rounded-lg text-sm transition"
          >
            Volver al panel
          </button>
        </div>
      </div>
    );
  }

  const modules = project.modules ?? [];
  const hechos = modules.filter(m => m.done).length;
  const ligados = project.serviceIds
    .map(sid => ({ id: sid, service: services.find(s => s.id === sid) }))
    .filter(x => x.service);
  const asignados = modules.filter(m => (m.assignedTo ?? []).length > 0).length;

  return (
    <div className="min-h-screen bg-gray-950">
      <header className="bg-gray-900 border-b border-gray-800 px-6 py-4">
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0">
            <button
              onClick={() => router.push('/?tab=projects')}
              className="text-gray-400 hover:text-white transition flex items-center gap-2 flex-shrink-0"
            >
              <ArrowLeft className="w-5 h-5" /> Volver
            </button>
            <div className="flex items-center gap-3 min-w-0">
              <div className="bg-red-700 p-2 rounded-lg flex-shrink-0">
                <FolderKanban className="w-5 h-5 text-white" />
              </div>
              <div className="min-w-0">
                <h1 className="text-lg font-bold text-white truncate">{project.name}</h1>
                <p className="text-xs text-gray-400">
                  Responsable: {nombreUsuario(project.assignedTo)}
                </p>
              </div>
            </div>
          </div>
          <div className="flex items-center gap-3 flex-shrink-0">
            <span className={`px-3 py-1 rounded-full text-xs font-bold ${STATUS_CLASS[project.status]}`}>
              {STATUS_LABEL[project.status]}
            </span>
            {/* Edita con el mismo formulario del panel, en vez de repetirlo aqui: el
                parametro abre el modal ya cargado con este proyecto. */}
            <button
              onClick={() => setEditando(true)}
              className="flex items-center gap-2 bg-blue-600 hover:bg-blue-500 text-white px-4 py-2 rounded-lg text-sm transition"
            >
              <Pencil className="w-4 h-4" /> Editar
            </button>
            <button
              onClick={async () => {
                setRefrescando(true);
                // El minimo de 400 ms es a proposito: con la respuesta en 20 ms el
                // giro no se llega a ver y el clic parece perdido.
                await Promise.all([cargar(), new Promise(r => setTimeout(r, 400))]);
                setRefrescando(false);
              }}
              disabled={refrescando}
              className="flex items-center gap-2 bg-gray-700 hover:bg-gray-600 text-white px-4 py-2 rounded-lg text-sm transition disabled:opacity-60 disabled:cursor-wait"
            >
              <RefreshCw className={`w-4 h-4 ${refrescando ? 'animate-spin' : ''}`} />{' '}
              {refrescando ? 'Actualizando...' : 'Actualizar'}
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-6 py-8">
        <div className="grid grid-cols-4 gap-4 mb-8">
          {[
            {
              label: 'Avance',
              value: project.progress + '%',
              color: progressTextClass(project.progress),
            },
            { label: 'Modulos completados', value: hechos + ' de ' + modules.length, color: 'text-white' },
            // Verde solo cuando no queda ninguno suelto; mientras falte alguno, ambar.
            {
              label: 'Modulos asignados',
              value: asignados + ' de ' + modules.length,
              color:
                modules.length > 0 && asignados === modules.length
                  ? 'text-green-400'
                  : 'text-yellow-400',
            },
            { label: 'Servicios ligados', value: String(ligados.length), color: 'text-blue-400' },
          ].map(m => (
            <div key={m.label} className="bg-gray-900 rounded-xl p-5 border border-gray-800">
              <p className="text-gray-400 text-xs mb-1">{m.label}</p>
              <p className={`text-2xl font-bold ${m.color}`}>{m.value}</p>
            </div>
          ))}
        </div>

        <div className="bg-gray-900 rounded-xl p-6 border border-gray-800 mb-6">
          <div className="flex items-end justify-between gap-4 mb-3">
            <p className="text-gray-400 text-sm">Avance del proyecto</p>
            <p className={`text-sm font-bold ${progressTextClass(project.progress)}`}>{project.progress}%</p>
          </div>
          <div className="h-2 bg-gray-800 rounded-full overflow-hidden">
            <div
              className={`h-full rounded-full transition-all ${progressBarClass(project.progress)}`}
              style={{ width: project.progress + '%' }}
            />
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 mt-3 text-xs text-gray-500">
            <span>
              Inicio:{' '}
              <span className="text-gray-300">
                {project.startDate ? formatFecha(project.startDate, true) : 'sin fijar'}
              </span>
            </span>
            <span>
              Finalizacion:{' '}
              <span className="text-gray-300">
                {project.endDate ? formatFecha(project.endDate, true) : 'sin fijar'}
              </span>
            </span>
            <span>Creado el {fecha(project.createdAt)}</span>
          </div>
        </div>

        {project.description && (
          <div className="bg-gray-900 rounded-xl p-6 border border-gray-800 mb-6">
            <p className="text-gray-400 text-xs mb-2">Descripcion</p>
            <p className="text-sm text-gray-200 whitespace-pre-line">{project.description}</p>
          </div>
        )}

        {project.env && (
          <div className="bg-gray-900 rounded-xl border border-gray-800 mb-6">
            <div className="px-6 py-4 border-b border-gray-800 flex items-center justify-between gap-3">
              <h2 className="text-sm font-semibold text-white">Variables de entorno (.env)</h2>
              <div className="flex items-center gap-2 flex-shrink-0">
                <button
                  onClick={() => copiarEnv(project.env!)}
                  className="flex items-center gap-1.5 bg-gray-800 hover:bg-gray-700 text-gray-300 px-3 py-1.5 rounded-lg text-xs transition"
                >
                  <Copy className="w-3.5 h-3.5" /> {copiado ? 'Copiado' : 'Copiar'}
                </button>
                <button
                  onClick={() => setVerEnv(v => !v)}
                  className="flex items-center gap-1.5 bg-gray-800 hover:bg-gray-700 text-gray-300 px-3 py-1.5 rounded-lg text-xs transition"
                >
                  {verEnv ? (
                    <>
                      <EyeOff className="w-3.5 h-3.5" /> Ocultar valores
                    </>
                  ) : (
                    <>
                      <Eye className="w-3.5 h-3.5" /> Mostrar valores
                    </>
                  )}
                </button>
              </div>
            </div>
            <pre className="px-6 py-4 text-xs font-mono text-gray-200 whitespace-pre-wrap break-all overflow-x-auto">
              {verEnv ? project.env : ocultarValores(project.env)}
            </pre>
          </div>
        )}

        <div className="grid grid-cols-3 gap-6">
          <div className="col-span-2 bg-gray-900 rounded-xl border border-gray-800">
            <div className="px-6 py-4 border-b border-gray-800 flex items-center justify-between">
              <div className="flex items-center gap-2 min-w-0">
                <h2 className="text-sm font-semibold text-white">Modulos</h2>
                {errorModulo && <span className="text-xs text-red-400 truncate">{errorModulo}</span>}
              </div>
              <span className="text-xs text-gray-500 flex-shrink-0">
                {hechos} de {modules.length} completados
              </span>
            </div>
            {modules.length === 0 && (
              <p className="px-6 py-8 text-center text-sm text-gray-500">Este proyecto no tiene modulos</p>
            )}
            <div className="divide-y divide-gray-800">
              {modules.map(modulo => (
                <div key={modulo.id} className="px-6 py-3">
                 <div className="flex items-start justify-between gap-4">
                  <button
                    type="button"
                    onClick={() => alternarModulo(modulo.id)}
                    disabled={guardando !== null}
                    aria-pressed={modulo.done}
                    title={modulo.done ? 'Marcar como pendiente' : 'Marcar como completado'}
                    className="flex items-start gap-3 min-w-0 text-left group rounded disabled:cursor-wait disabled:opacity-60"
                  >
                    {guardando === modulo.id ? (
                      <Loader2 className="w-4 h-4 text-gray-400 flex-shrink-0 mt-0.5 animate-spin" />
                    ) : modulo.done ? (
                      <CheckCircle2 className="w-4 h-4 text-green-400 flex-shrink-0 mt-0.5 transition group-hover:text-green-300" />
                    ) : (
                      <Circle className="w-4 h-4 text-gray-600 flex-shrink-0 mt-0.5 transition group-hover:text-gray-300" />
                    )}
                    <p
                      className={`text-sm transition ${
                        modulo.done
                          ? 'text-gray-400 line-through group-hover:text-gray-300'
                          : 'text-white'
                      }`}
                    >
                      {modulo.name}
                    </p>
                  </button>
                  {/* Los responsables se editan aqui mismo: el desplegable marca a
                      quien ya esta puesto y cada clic guarda al momento. */}
                  <div className="relative flex-shrink-0 max-w-[50%]">
                    <button
                      type="button"
                      onClick={() =>
                        setAsignacionAbierta(prev => (prev === modulo.id ? null : modulo.id))
                      }
                      disabled={guardando !== null}
                      title="Asignar responsables"
                      className="flex flex-wrap justify-end items-center gap-1 rounded-lg px-1.5 py-1 -mr-1.5 hover:bg-gray-800 transition disabled:cursor-wait disabled:opacity-60"
                    >
                      {(modulo.assignedTo ?? []).length === 0 ? (
                        <span className="text-xs text-gray-600 italic">
                          sin asignar
                        </span>
                      ) : (
                        (modulo.assignedTo ?? []).map(username => (
                          <span
                            key={username}
                            className="bg-gray-800 text-gray-300 text-xs px-2 py-0.5 rounded-full border border-gray-700"
                          >
                            {nombreUsuario(username)}
                          </span>
                        ))
                      )}
                      <Plus className="w-3.5 h-3.5 text-gray-600" />
                    </button>

                    {asignacionAbierta === modulo.id && (
                      <>
                        {/* Capa invisible: un clic fuera cierra el desplegable sin
                            tener que escuchar eventos en todo el documento. */}
                        <div
                          className="fixed inset-0 z-10"
                          onClick={() => setAsignacionAbierta(null)}
                        />
                        <div className="absolute right-0 top-full mt-1 z-20 w-56 max-h-64 overflow-auto bg-gray-900 border border-gray-700 rounded-lg shadow-xl py-1">
                          {users.length === 0 ? (
                            <p className="px-3 py-2 text-xs text-gray-500">
                              No hay usuarios disponibles
                            </p>
                          ) : (
                            users.map(usuario => {
                              const puesto = (modulo.assignedTo ?? []).includes(usuario.username);
                              return (
                                <button
                                  key={usuario.username}
                                  type="button"
                                  onClick={() => alternarAsignado(modulo.id, usuario.username)}
                                  disabled={guardando !== null}
                                  className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-xs hover:bg-gray-800 transition disabled:cursor-wait disabled:opacity-60"
                                >
                                  {puesto ? (
                                    <CheckCircle2 className="w-3.5 h-3.5 text-green-400 flex-shrink-0" />
                                  ) : (
                                    <Circle className="w-3.5 h-3.5 text-gray-600 flex-shrink-0" />
                                  )}
                                  <span
                                    className={`truncate ${puesto ? 'text-white' : 'text-gray-400'}`}
                                  >
                                    {usuario.name}
                                  </span>
                                </button>
                              );
                            })
                          )}
                        </div>
                      </>
                    )}
                  </div>
                 </div>

                 {/* Adjuntos: colgados del modulo y plegados por defecto, para que la
                     lista siga leyendose de un vistazo cuando no hay nada que mirar. */}
                 <div className="pl-7 mt-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      setAdjuntosAbiertos(prev => (prev === modulo.id ? null : modulo.id))
                    }
                    className="flex items-center gap-1.5 text-xs text-gray-500 hover:text-gray-300 transition"
                  >
                    <Paperclip className="w-3.5 h-3.5" />
                    {(modulo.files ?? []).length === 0
                      ? 'Sin archivos'
                      : (modulo.files ?? []).length === 1
                        ? '1 archivo'
                        : (modulo.files ?? []).length + ' archivos'}
                  </button>

                  {adjuntosAbiertos === modulo.id && (
                    <div className="mt-2 space-y-1.5">
                      {(modulo.files ?? []).map(archivo => (
                        <div
                          key={archivo.id}
                          className="flex items-center justify-between gap-3 bg-gray-800/60 border border-gray-700 rounded-lg px-3 py-2"
                        >
                          {esVisualizable(archivo.mime) ? (
                            <button
                              type="button"
                              onClick={() => setVistaPrevia({ moduloId: modulo.id, archivo })}
                              title="Ver archivo"
                              className="flex items-center gap-2 min-w-0 text-xs text-gray-200 hover:text-white transition group text-left"
                            >
                              <Eye className="w-3.5 h-3.5 flex-shrink-0 text-gray-500 group-hover:text-blue-400 transition" />
                              <span className="truncate">{archivo.name}</span>
                              <span className="text-gray-500 flex-shrink-0">
                                {formatTamano(archivo.size)}
                              </span>
                            </button>
                          ) : (
                            // Lo que no se puede mostrar sin riesgo se queda solo como
                            // descarga, y el titulo explica por que no hay boton de ver.
                            <span
                              title="Este tipo de archivo solo se puede descargar"
                              className="flex items-center gap-2 min-w-0 text-xs text-gray-300"
                            >
                              <Paperclip className="w-3.5 h-3.5 flex-shrink-0 text-gray-500" />
                              <span className="truncate">{archivo.name}</span>
                              <span className="text-gray-500 flex-shrink-0">
                                {formatTamano(archivo.size)}
                              </span>
                            </span>
                          )}
                          <div className="flex items-center gap-2 flex-shrink-0">
                            <a
                              href={urlArchivo(modulo.id, archivo.id)}
                              download={archivo.name}
                              title="Descargar"
                              className="text-gray-500 hover:text-blue-400 transition"
                            >
                              <Download className="w-3.5 h-3.5" />
                            </a>
                            <button
                              type="button"
                              onClick={() => borrarArchivo(modulo.id, archivo.id)}
                              disabled={borrandoArchivo !== null}
                              title="Borrar archivo"
                              className="text-gray-500 hover:text-red-400 transition disabled:opacity-50 disabled:cursor-wait"
                            >
                              {borrandoArchivo === archivo.id ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Trash2 className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </div>
                        </div>
                      ))}

                      <label
                        htmlFor={'archivo-' + modulo.id}
                        className={`inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg border border-dashed transition ${
                          subiendo === modulo.id
                            ? 'border-gray-700 text-gray-500 cursor-wait'
                            : 'border-gray-700 text-gray-400 hover:border-gray-600 hover:text-gray-200 cursor-pointer'
                        }`}
                      >
                        {subiendo === modulo.id ? (
                          <>
                            <Loader2 className="w-3.5 h-3.5 animate-spin" /> Subiendo...
                          </>
                        ) : (
                          <>
                            <Upload className="w-3.5 h-3.5" /> Adjuntar archivo
                          </>
                        )}
                      </label>
                      <input
                        id={'archivo-' + modulo.id}
                        type="file"
                        className="hidden"
                        disabled={subiendo !== null}
                        onChange={e => {
                          const archivo = e.target.files?.[0];
                          // Se limpia el input para que elegir dos veces el mismo
                          // archivo vuelva a disparar el evento.
                          e.target.value = '';
                          if (archivo) subirArchivo(modulo.id, archivo);
                        }}
                      />
                      <p className="text-[11px] text-gray-600">Maximo 10 MB por archivo.</p>
                    </div>
                  )}
                 </div>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-gray-900 rounded-xl border border-gray-800 h-fit">
            <div className="px-6 py-4 border-b border-gray-800 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <h2 className="text-sm font-semibold text-white">Servicios ligados</h2>
                {errorServicios && (
                  <span className="text-xs text-red-400 truncate">{errorServicios}</span>
                )}
              </div>
              <span className="text-xs text-gray-500 flex items-center gap-1.5 flex-shrink-0">
                {guardandoServicios && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {ligados.length} de {services.length}
              </span>
            </div>

            {/* Se listan todos los servicios, ligados o no, y la marca se alterna en
                el sitio. La flecha de la derecha sigue llevando al detalle: son dos
                acciones distintas y por eso son dos botones, no uno. */}
            {services.length === 0 ? (
              <p className="px-6 py-8 text-center text-sm text-gray-500">
                No hay servicios registrados
              </p>
            ) : (
              <div className="divide-y divide-gray-800">
                {services.map(service => {
                  const ligado = (project.serviceIds ?? []).includes(service.id);
                  return (
                    <div
                      key={service.id}
                      className="flex items-center gap-2 pr-3 hover:bg-gray-800/60 transition"
                    >
                      <button
                        type="button"
                        onClick={() => alternarServicio(service.id)}
                        disabled={guardandoServicios}
                        aria-pressed={ligado}
                        title={ligado ? 'Quitar del proyecto' : 'Ligar al proyecto'}
                        className="flex-1 min-w-0 flex items-center gap-3 px-6 py-3 text-left disabled:cursor-wait disabled:opacity-60"
                      >
                        {ligado ? (
                          <CheckCircle2 className="w-4 h-4 text-blue-400 flex-shrink-0" />
                        ) : (
                          <Circle className="w-4 h-4 text-gray-600 flex-shrink-0" />
                        )}
                        <span
                          className={`text-sm truncate ${ligado ? 'text-white' : 'text-gray-400'}`}
                        >
                          {service.name}
                        </span>
                      </button>

                      {/* El estado va en punto y no en icono: los iconos de check ya
                          significan "ligado" en esta misma fila. */}
                      <span
                        title={
                          service.status === 'up'
                            ? 'En linea' + (service.response ? ' - ' + service.response + 'ms' : '')
                            : service.status === 'down'
                              ? 'Caido'
                              : 'Verificando'
                        }
                        className={`w-2 h-2 rounded-full flex-shrink-0 ${
                          service.status === 'up'
                            ? 'bg-green-400'
                            : service.status === 'down'
                              ? 'bg-red-400'
                              : 'bg-yellow-400'
                        }`}
                      />
                      <button
                        type="button"
                        onClick={() => router.push('/services/' + service.id)}
                        title="Ver el servicio"
                        className="p-1 rounded text-gray-600 hover:text-white hover:bg-gray-700 transition flex-shrink-0"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </main>

      {editando && (
        <ProjectForm
          project={project}
          services={services}
          users={users}
          onSave={guardarEdicion}
          onClose={() => setEditando(false)}
        />
      )}

      {vistaPrevia && (
        <div
          className="fixed inset-0 z-50 bg-black/80 flex flex-col"
          onClick={() => setVistaPrevia(null)}
        >
          <div className="flex items-center justify-between gap-4 px-6 py-3 bg-gray-900 border-b border-gray-800">
            <p className="text-sm text-white truncate">{vistaPrevia.archivo.name}</p>
            <div className="flex items-center gap-3 flex-shrink-0">
              <a
                href={urlArchivo(vistaPrevia.moduloId, vistaPrevia.archivo.id, true)}
                target="_blank"
                rel="noopener noreferrer"
                onClick={e => e.stopPropagation()}
                title="Abrir en una pestana nueva"
                className="text-gray-400 hover:text-white transition"
              >
                <ExternalLink className="w-4 h-4" />
              </a>
              <a
                href={urlArchivo(vistaPrevia.moduloId, vistaPrevia.archivo.id)}
                download={vistaPrevia.archivo.name}
                onClick={e => e.stopPropagation()}
                title="Descargar"
                className="text-gray-400 hover:text-white transition"
              >
                <Download className="w-4 h-4" />
              </a>
              <button
                type="button"
                onClick={() => setVistaPrevia(null)}
                title="Cerrar (Esc)"
                className="text-gray-400 hover:text-white transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* stopPropagation para que un clic sobre el archivo no cierre la vista:
              solo cierra el clic en el fondo. */}
          <div className="flex-1 min-h-0 p-4 flex items-center justify-center">
            {esImagen(vistaPrevia.archivo.mime) ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={urlArchivo(vistaPrevia.moduloId, vistaPrevia.archivo.id, true)}
                alt={vistaPrevia.archivo.name}
                onClick={e => e.stopPropagation()}
                className="max-h-full max-w-full object-contain rounded-lg"
              />
            ) : (
              <iframe
                src={urlArchivo(vistaPrevia.moduloId, vistaPrevia.archivo.id, true)}
                title={vistaPrevia.archivo.name}
                onClick={e => e.stopPropagation()}
                className="w-full h-full bg-white rounded-lg"
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
