'use client';
import { useState } from 'react';
import { Calendar, ChevronRight, Pencil, Plus, Trash2 } from 'lucide-react';
import type { MonitorService } from '../hooks/useMonitor';
import { useRouter } from 'next/navigation';
import type { Project, useProjects } from '../hooks/useProjects';
import { STATUS_CLASS, STATUS_LABEL, progressBarClass, rangoDeFechas } from '../hooks/useProjects';
import ProjectForm from './ProjectForm';

type ProjectsTabProps = ReturnType<typeof useProjects> & { services: MonitorService[] };

function serviceDotClass(status: MonitorService['status'] | undefined) {
  if (status === 'up') return 'bg-green-500';
  if (status === 'down') return 'bg-red-500';
  return 'bg-gray-600';
}

export default function ProjectsTab({
  services,
  projects,
  users,
  loading,
  error,
  reload,
  addProject,
  updateProject,
  removeProject,
}: ProjectsTabProps) {
  const router = useRouter();
  // El formulario es el mismo componente que usa la ficha de un proyecto. Aqui solo
  // se decide a quien edita: null es un alta.
  const [showForm, setShowForm] = useState(false);
  const [editando, setEditando] = useState<Project | null>(null);
  const [actionError, setActionError] = useState('');
  // Proyecto en espera de confirmacion para borrarse. Borrar se lleva por delante
  // sus modulos y sus adjuntos, y no hay papelera: por eso se pregunta.
  const [aBorrar, setABorrar] = useState<Project | null>(null);
  const [borrando, setBorrando] = useState(false);

  const userName = (username: string) =>
    users.find(u => u.username === username)?.name ?? username;

  const iniciales = (username: string) =>
    userName(username)
      .split(' ')
      .filter(Boolean)
      .slice(0, 2)
      .map(palabra => palabra[0])
      .join('')
      .toUpperCase();

  const archivosDe = (project: Project) =>
    (project.modules ?? []).reduce((total, m) => total + (m.files ?? []).length, 0);

  // Quien participa en el proyecto, sin repetir, mirando todos sus modulos.
  const personasDe = (project: Project) =>
    Array.from(new Set((project.modules ?? []).flatMap(m => m.assignedTo ?? [])));

  const openCreate = () => {
    setEditando(null);
    setShowForm(true);
  };

  const openEdit = (project: Project) => {
    setEditando(project);
    setShowForm(true);
  };

  const confirmarBorrado = async () => {
    if (!aBorrar) return;
    setBorrando(true);
    setActionError('');
    try {
      await removeProject(aBorrar.id);
      setABorrar(null);
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'No se pudo borrar el proyecto');
      setABorrar(null);
    } finally {
      setBorrando(false);
    }
  };

  if (loading) {
    return <div className="bg-gray-900 rounded-xl p-8 text-center text-gray-500">Cargando proyectos...</div>;
  }

  if (error) {
    return (
      <div className="bg-red-950 border border-red-800 rounded-xl p-6 flex items-center justify-between">
        <p className="text-red-200">{error}</p>
        <button onClick={reload} className="bg-red-800 hover:bg-red-700 text-white px-4 py-2 rounded-lg text-sm transition">
          Reintentar
        </button>
      </div>
    );
  }

  return (
    <div>
      <div className="flex justify-end mb-4">
        <button onClick={openCreate} className="flex items-center gap-2 bg-red-700 hover:bg-red-600 text-white px-4 py-2 rounded-lg text-sm transition">
          <Plus className="w-4 h-4" /> Nuevo proyecto
        </button>
      </div>

      {actionError && (
        <div className="bg-red-950 border border-red-800 rounded-xl p-4 mb-4 text-sm text-red-200">
          {actionError}
        </div>
      )}

      {projects.length === 0 && (
        <div className="bg-gray-900 rounded-xl p-8 text-center text-gray-500">
          No hay proyectos registrados
        </div>
      )}

      {projects.map(project => (
        <div
          key={project.id}
          onClick={() => router.push('/projects/' + project.id)}
          className="bg-gray-900 rounded-xl p-5 border border-gray-800 hover:border-red-700 transition mb-3 cursor-pointer group"
        >
          <div className="flex items-start justify-between gap-4 mb-3">
            <div className="min-w-0">
              <h3 className="font-semibold text-white truncate group-hover:text-red-400 transition">{project.name}</h3>
              {project.description && (
                <p className="text-xs text-gray-400 mt-1">{project.description}</p>
              )}
              <p className="text-xs text-gray-500 mt-1">Responsable: {userName(project.assignedTo)}</p>
              {rangoDeFechas(project.startDate, project.endDate) && (
                <p className="text-xs text-gray-500 mt-1 flex items-center gap-1">
                  <Calendar className="w-3 h-3" />
                  {rangoDeFechas(project.startDate, project.endDate)}
                </p>
              )}
            </div>
            <div className="flex items-center gap-3 flex-shrink-0">
              <span className={`inline-block w-28 text-center px-3 py-1 rounded-full text-xs font-bold ${STATUS_CLASS[project.status]}`}>
                {STATUS_LABEL[project.status]}
              </span>
              <button
                onClick={e => { e.stopPropagation(); openEdit(project); }}
                className="text-gray-600 hover:text-white transition"
                aria-label={'Editar ' + project.name}
              >
                <Pencil className="w-4 h-4" />
              </button>
              <button
                onClick={e => { e.stopPropagation(); setABorrar(project); }}
                className="text-gray-600 hover:text-red-400 transition"
                aria-label={'Borrar ' + project.name}
              >
                <Trash2 className="w-4 h-4" />
              </button>
              <ChevronRight className="w-4 h-4 text-gray-600 group-hover:text-red-400 transition" />
            </div>
          </div>

          <div className="flex items-center gap-3 mb-3">
            <div className="flex-1 h-2 bg-gray-800 rounded-full overflow-hidden">
              <div className={`h-full rounded-full transition-all ${progressBarClass(project.progress)}`} style={{ width: project.progress + '%' }} />
            </div>
            <span className="text-xs font-bold text-gray-300 w-10 text-right">{project.progress}%</span>
          </div>

          {(project.modules?.length ?? 0) > 0 && (
            <div className="flex items-center justify-between gap-3 mb-3">
              <p className="text-xs text-gray-500">
                {project.modules.filter(m => m.done).length} de {project.modules.length} modulos completados
              </p>
              {personasDe(project).length > 0 && (
                <div className="flex items-center gap-1 flex-shrink-0">
                  {personasDe(project).map(username => (
                    <span
                      key={username}
                      title={userName(username)}
                      className="w-6 h-6 rounded-full bg-gray-800 border border-gray-700 text-[10px] font-bold text-gray-300 flex items-center justify-center"
                    >
                      {iniciales(username)}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          {project.serviceIds.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {project.serviceIds.map(id => {
                const service = services.find(s => s.id === id);
                return (
                  <span key={id} className="flex items-center gap-2 bg-gray-800 text-gray-300 text-xs px-2 py-1 rounded-lg border border-gray-700">
                    <span className={`w-2 h-2 rounded-full ${serviceDotClass(service?.status)}`} />
                    {service?.name ?? 'Servicio ' + id}
                  </span>
                );
              })}
            </div>
          )}
        </div>
      ))}

      {aBorrar && (
        <div
          onClick={() => !borrando && setABorrar(null)}
          className="fixed inset-0 bg-black/40 backdrop-blur-md flex items-center justify-center z-50 p-4"
        >
          <div
            onClick={e => e.stopPropagation()}
            className="bg-gray-900 rounded-2xl w-full max-w-sm border border-gray-700 p-6"
          >
            <h2 className="text-lg font-bold text-white">Eliminar proyecto</h2>
            <p className="text-sm text-gray-300 mt-3">
              Se va a eliminar <span className="font-semibold text-white">{aBorrar.name}</span>.
            </p>
            {/* Se dice que se pierde exactamente, porque no hay vuelta atras. */}
            <p className="text-xs text-gray-500 mt-2">
              Con el se borran sus {(aBorrar.modules ?? []).length} modulos
              {archivosDe(aBorrar) > 0 && ' y ' + archivosDe(aBorrar) + ' archivo(s) adjunto(s)'}.
              Esta accion no se puede deshacer.
            </p>
            <div className="flex gap-3 mt-6">
              <button
                onClick={() => setABorrar(null)}
                disabled={borrando}
                className="flex-1 bg-gray-700 hover:bg-gray-600 disabled:opacity-50 text-white py-2 rounded-lg transition"
              >
                Cancelar
              </button>
              <button
                onClick={confirmarBorrado}
                disabled={borrando}
                className="flex-1 bg-red-700 hover:bg-red-600 disabled:opacity-50 text-white py-2 rounded-lg transition font-semibold"
              >
                {borrando ? 'Eliminando...' : 'Eliminar'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showForm && (
        <ProjectForm
          project={editando}
          services={services}
          users={users}
          onSave={input => (editando ? updateProject(editando.id, input) : addProject(input))}
          onClose={() => setShowForm(false)}
        />
      )}
    </div>
  );
}
