import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  OnInit,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { Title } from '@angular/platform-browser';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { TuiLoader } from '@taiga-ui/core';
import { Subject, concatMap, filter, finalize, tap } from 'rxjs';

import { Gallery } from '../../entities/gallery/gallery.model';
import { GalleryService } from '../../entities/gallery/gallery.service';
import { Photo } from '../../entities/photo/photo.model';
import { PhotoService, UploadProgress } from '../../entities/photo/photo.service';
import { TaigaUiModule } from '../../shared/taiga.module';

interface UploadItem {
  id: string;
  file: File;
  state: 'pending' | 'uploading' | 'committing' | 'done' | 'error';
  progress: number;
}

const ALLOWED_TYPES: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
};

@Component({
  selector: 'app-gallery-page-admin',
  imports: [RouterLink, ReactiveFormsModule, TuiLoader, TaigaUiModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './gallery-page.component.html',
  styleUrl: './gallery-page.component.scss',
})
export class GalleryPageAdmin implements OnInit {
  readonly #route = inject(ActivatedRoute);
  readonly #galleryService = inject(GalleryService);
  readonly #photoService = inject(PhotoService);
  readonly #title = inject(Title);
  readonly #destroyRef = inject(DestroyRef);

  readonly gallery = signal<Gallery | null>(null);
  readonly photos = signal<Photo[]>([]);
  readonly loading = signal(true);
  readonly error = signal(false);
  readonly uploads = signal<UploadItem[]>([]);
  readonly coverError = signal(false);

  /** Контрол — только источник файлов; список загрузок рисуется собственным upload-list. */
  protected readonly form = new FormGroup({
    files: new FormControl<File[]>([], { nonNullable: true }),
  });

  #counter = 0;

  readonly acceptedTypes = Object.keys(ALLOWED_TYPES).join(',');
  readonly maxFileSize = 10 * 1000 * 1000; // 10 MB — лимит на бэкенде

  /** Очередь загрузок: элементы обрабатываются строго по одному (concatMap). */
  readonly #queue$ = new Subject<{ galleryId: string; item: UploadItem }>();

  ngOnInit(): void {
    const id = this.#route.snapshot.paramMap.get('id');
    if (id) this.#load(id);

    this.#queue$
      .pipe(
        concatMap(({ galleryId, item }) => this.#uploadOne(galleryId, item)),
        takeUntilDestroyed(this.#destroyRef),
      )
      .subscribe();

    this.form.controls.files.valueChanges
      .pipe(takeUntilDestroyed(this.#destroyRef))
      .subscribe((files) => this.#enqueueFiles(files));
  }

  #load(id: string): void {
    this.#galleryService
      .get(id)
      .pipe(
        tap((gallery) => {
          this.gallery.set(gallery);
          this.#title.setTitle(`${gallery.title} — self-pins`);
        }),
        // Фото отдаются по slug: владелец проходит hasGalleryAccess на бэкенде
        concatMap((gallery) => this.#galleryService.photosByGallery(gallery)),
        finalize(() => this.loading.set(false)),
        takeUntilDestroyed(this.#destroyRef),
      )
      .subscribe({
        next: (photos) => this.photos.set(photos),
        error: () => this.error.set(true),
      });
  }

  /** Отбор файлов: фильтр по типу и размеру → очередь; контрол очищается после постановки. */
  #enqueueFiles(files: readonly File[]): void {
    const galleryId = this.gallery()?.id;
    if (!galleryId) return;
    for (const file of files) {
      if (!ALLOWED_TYPES[file.type] || file.size > this.maxFileSize) continue;
      const item: UploadItem = {
        id: `upload-${++this.#counter}`,
        file,
        state: 'pending',
        progress: 0,
      };
      this.uploads.update((current) => [...current, item]);
      this.#queue$.next({ galleryId, item });
    }
    // Контрол — только источник файлов: после постановки в очередь очищаем.
    this.form.controls.files.reset([], { emitEvent: false });
  }

  removeUpload(item: UploadItem): void {
    this.uploads.update((current) => current.filter((u) => u.id !== item.id));
  }

  /** presign → PUT с прогрессом → commit; все шаги — реактивная цепочка. */
  #uploadOne(galleryId: string, item: UploadItem) {
    this.#patchUpload(item.id, { state: 'uploading' });
    return this.#photoService.presign(item.file.type).pipe(
      concatMap(({ uploadUrl, key }) =>
        this.#photoService.uploadToPresigned(uploadUrl, item.file).pipe(
          tap((progress: UploadProgress) => {
            this.#patchUpload(item.id, {
              progress: Math.round((progress.loaded / progress.total) * 100),
            });
          }),
          // commit — ровно один раз: пропускаем только финальное событие загрузки.
          filter((progress) => progress.done),
          concatMap(() => {
            this.#patchUpload(item.id, { state: 'committing', progress: 100 });
            return this.#photoService.commit(galleryId, key);
          }),
        ),
      ),
      tap((photo) => {
        this.#patchUpload(item.id, { state: 'done' });
        this.photos.update((photos) => [...photos, photo]);
      }),
      tap({
        error: () => this.#patchUpload(item.id, { state: 'error' }),
      }),
    );
  }

  #patchUpload(id: string, patch: Partial<UploadItem>): void {
    this.uploads.update((current) => current.map((u) => (u.id === id ? { ...u, ...patch } : u)));
  }

  removePhoto(photo: Photo): void {
    if (!window.confirm('Delete this photo?')) return;
    this.#photoService
      .delete(photo.id)
      .pipe(takeUntilDestroyed(this.#destroyRef))
      .subscribe({
        next: () => {
          this.photos.update((photos) => photos.filter((p) => p.id !== photo.id));
          // Удаляем фото-обложку: бэк сбрасывает cover_photo_id (FK SET NULL)
          const gallery = this.gallery();
          if (gallery && gallery.coverPhotoId === photo.id) {
            this.gallery.set({ ...gallery, coverPhotoId: null });
          }
        },
        error: () => {
          // остаёмся на месте при ошибке
        },
      });
  }

  /** Сделать фото обложкой галереи; ответ — обновлённая галерея. */
  setCover(photo: Photo): void {
    const gallery = this.gallery();
    if (!gallery || gallery.coverPhotoId === photo.id) return;
    this.coverError.set(false);
    this.#galleryService
      .setCover(gallery.id, photo.id)
      .pipe(takeUntilDestroyed(this.#destroyRef))
      .subscribe({
        next: (updated) => this.gallery.set(updated),
        error: () => this.coverError.set(true),
      });
  }
}
