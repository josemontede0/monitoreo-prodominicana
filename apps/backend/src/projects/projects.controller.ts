import {
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  UnsupportedMediaTypeException,
  Param,
  Patch,
  Post,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { createReadStream } from "fs";
import type { Response } from "express";
import type { ProjectInput } from "./project.interface";
// ArchivoSubido va aparte como "import type": con isolatedModules y
// emitDecoratorMetadata, un tipo usado en una firma decorada (@UploadedFile)
// no puede entrar por un import normal.
import type { ArchivoSubido } from "./projects.service";
import { MAX_FILE_SIZE, ProjectsService, esVisualizable } from "./projects.service";

@Controller("projects")
export class ProjectsController {
  constructor(private readonly projects: ProjectsService) {}

  @Get()
  getAll() {
    return this.projects.getAll();
  }

  @Get(":id")
  getOne(@Param("id") id: string) {
    return this.projects.getOne(Number(id));
  }

  @Post()
  create(@Body() body: ProjectInput) {
    return this.projects.add(body);
  }

  @Patch(":id")
  update(@Param("id") id: string, @Body() body: ProjectInput) {
    return this.projects.update(Number(id), body);
  }

  @Delete(":id")
  remove(@Param("id") id: string) {
    return { ok: this.projects.remove(Number(id)) };
  }

  // --- Adjuntos de los modulos ---

  // El limite lo aplica el interceptor, que corta la subida en cuanto se pasa en vez
  // de cargar el archivo entero en memoria para rechazarlo despues.
  @Post(":id/modules/:moduleId/files")
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: MAX_FILE_SIZE } }))
  addFile(
    @Param("id") id: string,
    @Param("moduleId") moduleId: string,
    @UploadedFile() file: ArchivoSubido,
  ) {
    const updated = this.projects.addFile(Number(id), Number(moduleId), file);
    if (!updated) throw new NotFoundException("Proyecto o modulo no encontrado");
    return updated;
  }

  // Vista previa: sirve el archivo en linea, para verlo sin descargarlo. Solo para
  // los tipos de MIMES_VISUALIZABLES; el resto sigue saliendo por /download, porque
  // servir en linea un HTML o un SVG lo ejecutaria en el dominio de la app.
  @Get(":id/modules/:moduleId/files/:fileId/view")
  view(
    @Param("id") id: string,
    @Param("moduleId") moduleId: string,
    @Param("fileId") fileId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const encontrado = this.projects.findFile(Number(id), Number(moduleId), fileId);
    if (!encontrado) throw new NotFoundException("Archivo no encontrado");
    if (!esVisualizable(encontrado.meta.mime)) {
      throw new UnsupportedMediaTypeException("Este tipo de archivo no se puede previsualizar");
    }

    res.set({
      "Content-Disposition":
        'inline; filename="' + encontrado.meta.name.replace(/[^\x20-\x7e]/g, "_") + '"',
      // El tipo guardado al subir, nunca uno adivinado del contenido.
      "Content-Type": encontrado.meta.mime,
      // nosniff: el navegador respeta el tipo declarado y no reinterpreta el archivo.
      // sandbox: aunque algo se colara, se abre sin scripts ni acceso al origen.
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'",
    });
    return new StreamableFile(createReadStream(encontrado.ruta));
  }

  @Get(":id/modules/:moduleId/files/:fileId")
  download(
    @Param("id") id: string,
    @Param("moduleId") moduleId: string,
    @Param("fileId") fileId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const encontrado = this.projects.findFile(Number(id), Number(moduleId), fileId);
    if (!encontrado) throw new NotFoundException("Archivo no encontrado");

    const nombre = encontrado.meta.name;
    res.set({
      // Siempre "attachment" y siempre octet-stream: un .html o un .svg subido al
      // proyecto se descarga, no se abre ejecutandose en el dominio de la app.
      "Content-Disposition":
        'attachment; filename="' +
        nombre.replace(/[^\x20-\x7e]/g, "_") +
        "\"; filename*=UTF-8''" +
        encodeURIComponent(nombre),
      "Content-Type": "application/octet-stream",
    });
    return new StreamableFile(createReadStream(encontrado.ruta));
  }

  @Delete(":id/modules/:moduleId/files/:fileId")
  removeFile(
    @Param("id") id: string,
    @Param("moduleId") moduleId: string,
    @Param("fileId") fileId: string,
  ) {
    const updated = this.projects.removeFile(Number(id), Number(moduleId), fileId);
    if (!updated) throw new NotFoundException("Archivo no encontrado");
    return updated;
  }
}
