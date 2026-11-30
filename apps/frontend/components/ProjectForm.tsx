'use client';
import { useEffect, useRef, useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import type { MonitorService } from '../hooks/useMonitor';
import type { AssignableUser, Project, ProjectInput, ProjectStatus } from '../hooks/useProjects';
import { STATUS_LABEL, progressBarClass, progressOf } from '../hooks/useProjects';

// Los mismos siete que aplica el backend cuando se crea un proyecto sin modulos.
// Se repiten aqui para que el formulario de alta los muestre y se puedan ajustar
// antes de guardar.
const DEFAULT_MODULE_NAMES = [
  'Levantamiento de requerimientos',
  'Diseno',
  'Desarrollo',
  'Pruebas',
  'Documentacion',
  'Despliegue',
  'Capacitacion',
];

// De un proyecto existente se copian sus valores; de uno nuevo, los de partida.
// La copia es profunda en los modulos: el formulario los edita en sitio y no debe
// tocar el objeto que vino del servidor.
function formularioDe(project: Project | null, users: AssignableUser[]): ProjectInput {
  if (!project) {
    return {
      name: '',
      description: '',
      env: '',
      serviceIds: [],
      assignedTo: users[0]?.username ?? '',
      status: 'iniciado',
      startDate: '',
      endDate: '',
      modules: DEFAULT_MODULE_NAMES.map(name => ({ name, done: false, assignedTo: [] })),
    };
  }
  return {
    name: project.name,
    description: project.description ?? '',
    env: project.env ?? '',
    serviceIds: [...project.serviceIds],
    assignedTo: project.assignedTo,
    status: project.status,
    startDate: project.startDate ?? '',
    endDate: project.endDate ?? '',
    modules: (project.modules ?? []).map(m => ({
      name: m.name,
      done: m.done,
      assignedTo: [...(m.assignedTo ?? [])],
    })),
  };
}

interface ProjectFormProps {
  // null = alta. Si viene un proyecto, se edita ese.
  project: Project | null;
  services: MonitorService[];
  users: AssignableUser[];
  // Guarda y devuelve cuando el servidor confirma. Si lanza, el mensaje se pinta
  // dentro del formulario y el panel se queda abierto con lo escrito.
  onSave: (input: ProjectInput) => Promise<unknown>;
  onClose: () => void;
}

// El formulario vive aqui y no en el panel de proyectos porque lo abren dos
// pantallas: el listado y la ficha de un proyecto. Cada una lo monta sobre su
// propio fondo y decide que hacer al guardar.
export default function ProjectForm({ project, services, users, onSave, onClose }: ProjectFormProps) {
  const [form, setForm] = useState<ProjectInput>(() => formularioDe(project, users));
  // Copia de como entro el formulario, para saber si hay algo que perder al salir.
  const inicial = useRef(JSON.stringify(formularioDe(project, users)));
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const userName = (username: string) =>
    users.find(u => u.username === username)?.name ?? username;

  const addModule = () =>
    setForm(p => ({ ...p, modules: [...p.modules, { name: '', done: false, assignedTo: [] }] }));

  const assignPerson = (index: number, username: string) =>
    setForm(p => ({
      ...p,
      modules: p.modules.map((m, i) =>
        i === index && !m.assignedTo.includes(username)
          ? { ...m, assignedTo: [...m.assignedTo, username] }
          : m,
      ),
    }));

  const unassignPerson = (index: number, username: string) =>
    setForm(p => ({
      ...p,
      modules: p.modules.map((m, i) =>
        i === index ? { ...m, assignedTo: m.assignedTo.filter(u => u !== username) } : m,
      ),
    }));

  const renameModule = (index: number, name: string) =>
    setForm(p => ({
      ...p,
      modules: p.modules.map((m, i) => (i === index ? { ...m, name } : m)),
    }));

  const toggleModule = (index: number) =>
    setForm(p => ({
      ...p,
      modules: p.modules.map((m, i) => (i === index ? { ...m, done: !m.done } : m)),
    }));

  const removeModule = (index: number) =>
    setForm(p => ({ ...p, modules: p.modules.filter((_, i) => i !== index) }));

  const toggleServiceId = (id: number) =>
    setForm(prev => ({
      ...prev,
      serviceIds: prev.serviceIds.includes(id)
        ? prev.serviceIds.filter(s => s !== id)
        : [...prev.serviceIds, id],
    }));

  const handleSave = async () => {
    if (!form.name.trim()) {
      setFormError('El nombre del proyecto es obligatorio');
      return;
    }
    if (!form.assignedTo) {
      setFormError('Selecciona un responsable');
      return;
    }
    if (form.modules.some(m => !m.name.trim())) {
      setFormError('Todos los modulos necesitan un nombre');
      return;
    }
    if (form.startDate && form.endDate && form.endDate < form.startDate) {
      setFormError('La fecha de finalizacion no puede ser anterior a la de inicio');
      return;
    }
    setSaving(true);
    setFormError('');
    try {
      await onSave(form);
      onClose();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'No se pudo guardar el proyecto');
      setSaving(false);
    }
  };

  // Salir por fuera del panel o con Escape es comodo, pero tambien es facil de
  // hacer sin querer. Si no se ha tocado nada, cierra directo; si hay cambios, se
  // pregunta antes, que es lo unico que separa un clic distraido de perder el rato
  // que se lleva llenando esto.
  const hayCambios = JSON.stringify(form) !== inicial.current;
  const intentarCerrar = () => {
    if (saving) return;
    if (hayCambios && !window.confirm('Hay cambios sin guardar. Salir de todos modos?')) return;
    onClose();
  };

  useEffect(() => {
    const alTeclear = (e: KeyboardEvent) => {
      if (e.key === 'Escape') intentarCerrar();
    };
    window.addEventListener('keydown', alTeclear);
    return () => window.removeEventListener('keydown', alTeclear);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hayCambios, saving]);

  // Un arrastre que empieza dentro del panel y suelta fuera dispara el clic del
  // fondo. Se exige que el raton se haya pulsado tambien en el fondo.
  const pulsadoEnFondo = useRef(false);

  // El fondo se ve a traves: el velo es ligero y el desenfoque lo separa del panel,
  // de modo que se sigue sabiendo sobre que pagina se esta editando.
  return (
    <div
      onMouseDown={e => {
        pulsadoEnFondo.current = e.target === e.currentTarget;
      }}
      onClick={e => {
        if (e.target === e.currentTarget && pulsadoEnFondo.current) intentarCerrar();
      }}
      className="fixed inset-0 bg-black/40 backdrop-blur-md flex items-center justify-center z-50 p-4"
    >
      {/* Columna flex en vez de un panel con scroll: asi la cabecera se queda
          fija arriba y la X sigue a mano por muy abajo que se baje. */}
      <div className="bg-gray-900 rounded-2xl w-full max-w-md border border-gray-700 max-h-full flex flex-col overflow-hidden">
        <div className="flex items-start justify-between gap-3 px-6 pt-6 pb-4 shrink-0">
          <h2 className="text-lg font-bold text-white">
            {project === null ? 'Nuevo proyecto' : 'Editar proyecto'}
          </h2>
          <button
            onClick={intentarCerrar}
            aria-label="Cerrar"
            title="Cerrar"
            className="-mr-2 -mt-1 text-gray-400 hover:text-white hover:bg-gray-800 rounded-lg p-1.5 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* min-h-0 es imprescindible: en una columna flex los hijos tienen
            min-height:auto y sin esto el cuerpo creceria en vez de desplazarse. */}
        <div className="overflow-y-auto min-h-0 px-6 pb-6">
        <div className="grid gap-3">
          <input
            className="bg-gray-800 text-white rounded-lg px-4 py-2 outline-none border border-gray-700 focus:border-red-500"
            placeholder="Nombre del proyecto"
            value={form.name}
            onChange={e => setForm(p => ({ ...p, name: e.target.value }))}
          />

          <textarea
            className="bg-gray-800 text-white rounded-lg px-4 py-2 outline-none border border-gray-700 focus:border-red-500 resize-none"
            rows={3}
            placeholder="Descripcion (opcional)"
            value={form.description}
            onChange={e => setForm(p => ({ ...p, description: e.target.value }))}
          />

          <select
            className="bg-gray-800 text-white rounded-lg px-4 py-2 outline-none border border-gray-700"
            value={form.assignedTo}
            onChange={e => setForm(p => ({ ...p, assignedTo: e.target.value }))}
          >
            <option value="">Selecciona un responsable</option>
            {users.map(u => (
              <option key={u.username} value={u.username}>{u.name}</option>
            ))}
          </select>

          <div>
            <label className="text-xs text-gray-400">Estado</label>
            <select
              className="mt-1 w-full bg-gray-800 text-white rounded-lg px-4 py-2 outline-none border border-gray-700"
              value={form.status}
              onChange={e => setForm(p => ({ ...p, status: e.target.value as ProjectStatus }))}
            >
              {(Object.keys(STATUS_LABEL) as ProjectStatus[]).map(status => (
                <option key={status} value={status}>{STATUS_LABEL[status]}</option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs text-gray-400">Fecha de inicio</label>
              <input
                type="date"
                className="mt-1 w-full bg-gray-800 text-white rounded-lg px-3 py-2 text-sm outline-none border border-gray-700 focus:border-red-500 [color-scheme:dark]"
                value={form.startDate}
                onChange={e => setForm(p => ({ ...p, startDate: e.target.value }))}
              />
            </div>
            <div>
              <label className="text-xs text-gray-400">Fecha de finalizacion</label>
              <input
                type="date"
                // El calendario del navegador ya no deja elegir un dia anterior al inicio.
                min={form.startDate || undefined}
                className="mt-1 w-full bg-gray-800 text-white rounded-lg px-3 py-2 text-sm outline-none border border-gray-700 focus:border-red-500 [color-scheme:dark]"
                value={form.endDate}
                onChange={e => setForm(p => ({ ...p, endDate: e.target.value }))}
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs text-gray-400">Modulos</label>
              {/* El progreso no se teclea: es el reflejo de los modulos marcados. */}
              <span className="text-xs font-bold text-gray-300">
                {progressOf(form.modules)}% ({form.modules.filter(m => m.done).length}/{form.modules.length})
              </span>
            </div>

            <div className="h-1.5 bg-gray-800 rounded-full overflow-hidden mb-2">
              <div
                className={`h-full rounded-full transition-all ${progressBarClass(progressOf(form.modules))}`}
                style={{ width: progressOf(form.modules) + '%' }}
              />
            </div>

            <div className="grid gap-2 max-h-64 overflow-y-auto">
              {form.modules.length === 0 && (
                <p className="text-xs text-gray-600">Sin modulos: el progreso se queda en 0%.</p>
              )}
              {form.modules.map((modulo, index) => {
                const libres = users.filter(u => !modulo.assignedTo.includes(u.username));
                return (
                  <div key={index} className="bg-gray-800 rounded-lg border border-gray-700 p-2">
                    <div className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        className="accent-red-600 flex-shrink-0"
                        checked={modulo.done}
                        onChange={() => toggleModule(index)}
                        aria-label={'Marcar ' + (modulo.name || 'modulo sin nombre')}
                      />
                      <input
                        className="flex-1 min-w-0 bg-gray-900 text-white rounded-lg px-3 py-1 text-sm outline-none border border-gray-700 focus:border-red-500"
                        placeholder="Nombre del modulo"
                        value={modulo.name}
                        onChange={e => renameModule(index, e.target.value)}
                      />
                      <button
                        type="button"
                        onClick={() => removeModule(index)}
                        className="text-gray-600 hover:text-red-400 transition flex-shrink-0"
                        aria-label={'Borrar ' + (modulo.name || 'modulo sin nombre')}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-1 mt-2 pl-6">
                      {modulo.assignedTo.map(username => (
                        <span
                          key={username}
                          className="flex items-center gap-1 bg-gray-700 text-gray-200 text-xs pl-2 pr-1 py-0.5 rounded-full"
                        >
                          {userName(username)}
                          <button
                            type="button"
                            onClick={() => unassignPerson(index, username)}
                            className="text-gray-400 hover:text-red-400 transition"
                            aria-label={'Quitar a ' + userName(username)}
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </span>
                      ))}
                      {libres.length > 0 && (
                        <select
                          value=""
                          onChange={e => e.target.value && assignPerson(index, e.target.value)}
                          className="bg-gray-900 text-gray-400 text-xs rounded-full px-2 py-0.5 border border-gray-700 outline-none cursor-pointer"
                          aria-label={'Asignar a ' + (modulo.name || 'modulo sin nombre')}
                        >
                          <option value="">+ Asignar</option>
                          {libres.map(u => (
                            <option key={u.username} value={u.username}>{u.name}</option>
                          ))}
                        </select>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <button
              type="button"
              onClick={addModule}
              className="mt-2 flex items-center gap-1 text-xs text-gray-400 hover:text-white transition"
            >
              <Plus className="w-3 h-3" /> Agregar modulo
            </button>
          </div>

          <div>
            <label className="text-xs text-gray-400">Variables de entorno (.env)</label>
            {/* Texto libre a proposito: el contenido se archiva tal cual se pega,
                sin validar la sintaxis ni expandir nada. */}
            <textarea
              className="mt-1 w-full bg-gray-800 text-white rounded-lg px-3 py-2 text-xs font-mono outline-none border border-gray-700 focus:border-red-500 resize-y"
              rows={6}
              spellCheck={false}
              placeholder={'PORT=4000\nSMTP_HOST=10.25.1.68'}
              value={form.env}
              onChange={e => setForm(p => ({ ...p, env: e.target.value }))}
            />
            <p className="text-xs text-gray-600 mt-1">
              Opcional. Una variable por linea; se guarda tal cual se pega.
            </p>
          </div>

          <div>
            <label className="text-xs text-gray-400">Servicios ligados</label>
            <div className="mt-2 grid gap-2 max-h-40 overflow-y-auto">
              {services.length === 0 && <p className="text-xs text-gray-600">No hay servicios monitoreados</p>}
              {services.map(service => (
                <label key={service.id} className="flex items-center gap-2 text-sm text-gray-300 cursor-pointer">
                  <input
                    type="checkbox"
                    className="accent-red-600"
                    checked={form.serviceIds.includes(service.id)}
                    onChange={() => toggleServiceId(service.id)}
                  />
                  {service.name}
                </label>
              ))}
            </div>
          </div>
        </div>

        {formError && <p className="text-red-400 text-sm mt-3">{formError}</p>}

        <div className="flex gap-3 mt-5">
          <button onClick={intentarCerrar} className="flex-1 bg-gray-700 hover:bg-gray-600 text-white py-2 rounded-lg transition">
            Cancelar
          </button>
          <button onClick={handleSave} disabled={saving} className="flex-1 bg-red-700 hover:bg-red-600 disabled:opacity-50 text-white py-2 rounded-lg transition font-semibold">
            {saving ? 'Guardando...' : 'Guardar'}
          </button>
        </div>
        </div>
      </div>
    </div>
  );
}
