import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import { Photo } from './photo.model';

export interface UploadProgress {
  readonly file: File;
  readonly loaded: number;
  readonly total: number;
  readonly done: boolean;
}

@Injectable({ providedIn: 'root' })
export class PhotoService {
  readonly #http = inject(HttpClient);

  /** Запросить presigned PUT URL (прямая загрузка файла в MinIO). */
  presign(contentType: string) {
    return this.#http.post<{ uploadUrl: string; key: string }>('/api/admin/photos/presign', {
      contentType,
    });
  }

  /** Финализация: сервер строит thumb и пишет запись в БД. */
  commit(galleryId: string, key: string) {
    return this.#http.post<Photo>('/api/admin/photos/commit', { galleryId, key });
  }

  delete(id: string) {
    return this.#http.delete<void>(`/api/admin/photos/${id}`);
  }

  /**
   * Прямой PUT файла на presigned URL с прогрессом.
   * XMLHttpRequest, а не HttpClient: fetch-бэкенд Angular не эмитит upload-progress.
   */
  uploadToPresigned(uploadUrl: string, file: File): Observable<UploadProgress> {
    return new Observable((observer) => {
      const xhr = new XMLHttpRequest();
      xhr.open('PUT', uploadUrl);
      xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');

      xhr.upload.onprogress = (event) => {
        observer.next({
          file,
          loaded: event.loaded,
          total: event.total,
          done: false,
        });
      };
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          observer.next({ file, loaded: file.size, total: file.size, done: true });
          observer.complete();
        } else {
          observer.error(new Error(`Upload failed: ${xhr.status}`));
        }
      };
      xhr.onerror = () => observer.error(new Error('Upload failed: network error'));
      xhr.onabort = () => observer.error(new Error('Upload aborted'));

      xhr.send(file);

      return () => xhr.abort();
    });
  }
}
