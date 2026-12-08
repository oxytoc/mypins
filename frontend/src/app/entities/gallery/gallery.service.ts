import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';

import {
  Gallery,
  CreateGalleryRequest,
  GalleryCardsResponse,
  UpdateGalleryRequest,
} from './gallery.model';
import { Photo, PhotoFeedResponse } from '../photo/photo.model';

@Injectable({ providedIn: 'root' })
export class GalleryService {
  readonly #http = inject(HttpClient);

  /** Публичная лента фото (курсорная пагинация). */
  publicFeed(cursor?: string) {
    const params = new HttpParams().set('cursor', cursor ?? '');
    return this.#http.get<PhotoFeedResponse>('/api/galleries/public', {
      params: cursor ? params : {},
    });
  }

  /** Карточки публичных галерей для главной (курсорная пагинация). */
  cards(cursor?: string) {
    const params = new HttpParams().set('cursor', cursor ?? '');
    return this.#http.get<GalleryCardsResponse>('/api/galleries/cards', {
      params: cursor ? params : {},
    });
  }

  bySlug(slug: string) {
    return this.#http.get<Gallery>(`/api/galleries/${slug}`);
  }

  requestAccess(slug: string, pinCode: string) {
    return this.#http.post<{ granted: boolean }>(`/api/galleries/${slug}/access`, { pinCode });
  }

  photos(slug: string) {
    return this.#http.get<Photo[]>(`/api/galleries/${slug}/photos`);
  }

  /** Фото галереи по id (админский контекст). */
  photosByGallery(gallery: Gallery) {
    // Бэкенд отдаёт фото только по slug: /api/galleries/{slug}/photos,
    // владелец проходит проверку hasGalleryAccess.
    return this.#http.get<Photo[]>(`/api/galleries/${gallery.slug}/photos`);
  }

  // --- Админские ---

  list() {
    return this.#http.get<Gallery[]>('/api/admin/galleries');
  }

  create(request: CreateGalleryRequest) {
    return this.#http.post<Gallery>('/api/admin/galleries', request);
  }

  get(id: string) {
    return this.#http.get<Gallery>(`/api/admin/galleries/${id}`);
  }

  update(id: string, request: UpdateGalleryRequest) {
    return this.#http.put<Gallery>(`/api/admin/galleries/${id}`, request);
  }

  /** Обложка галереи: null = сброс (auto-fallback на последнее фото). */
  setCover(id: string, coverPhotoId: string | null) {
    return this.#http.put<Gallery>(`/api/admin/galleries/${id}/cover`, { coverPhotoId });
  }

  /** Порядок карточек на главной: sort_order = индекс в списке. */
  reorder(ids: string[]) {
    return this.#http.put<void>('/api/admin/galleries/order', { ids });
  }

  delete(id: string) {
    return this.#http.delete<void>(`/api/admin/galleries/${id}`);
  }
}
