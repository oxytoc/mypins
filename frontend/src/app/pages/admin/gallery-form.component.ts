import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  OnInit,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { Title } from '@angular/platform-browser';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TuiLoader } from '@taiga-ui/core';
import { Observable, catchError, concatMap, filter, finalize, from, mapTo, of, tap } from 'rxjs';

import { CreateGalleryRequest, UpdateGalleryRequest } from '../../entities/gallery/gallery.model';
import { GalleryService } from '../../entities/gallery/gallery.service';
import { PhotoService } from '../../entities/photo/photo.service';
import { TaigaUiModule } from '../../shared/taiga.module';

const ALLOWED_TYPES: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
};

const PIN_PATTERN = /^\d{4}$/;

class UploadItem {
  readonly state = signal<'uploading' | 'done' | 'error'>('uploading');
  readonly progress = signal(0);

  constructor(
    readonly id: string,
    readonly file: File,
  ) {}
}

@Component({
  selector: 'app-gallery-form',
  imports: [RouterLink, ReactiveFormsModule, TuiLoader, TaigaUiModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './gallery-form.component.html',
  styleUrl: './gallery-form.component.scss',
})
export class GalleryForm implements OnInit {
  readonly #route = inject(ActivatedRoute);
  readonly #router = inject(Router);
  readonly #galleryService = inject(GalleryService);
  readonly #photoService = inject(PhotoService);
  readonly #title = inject(Title);
  readonly #destroyRef = inject(DestroyRef);

  readonly saving = signal(false);
  readonly loading = signal(false);
  readonly error = signal(false);
  /** Галерея уже создана в этой сессии формы — Save заблокирован, дубли исключены. */
  readonly created = signal(false);
  readonly failedUploads = signal(0);
  /** Id созданной галереи как signal — для ссылки «Open gallery» при частичном сбое. */
  readonly createdGalleryId = signal<string | null>(null);

  /** Id из маршрута (режим редактирования). */
  galleryId: string | null = null;

  protected readonly form = new FormGroup({
    title: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.maxLength(120), Validators.pattern(/\S/)],
    }),
    description: new FormControl('', { nonNullable: true }),
    isPrivate: new FormControl(false, { nonNullable: true }),
    /** Валидаторы выставляются в #syncPinValidators в зависимости от режима и isPrivate. */
    pinCode: new FormControl('', { nonNullable: true }),
    /** Источник выбранных файлов; список загрузок рисуется собственным upload-list. */
    files: new FormControl<File[]>([], { nonNullable: true }),
  });

  /** isPrivate как signal — для @if в шаблоне при OnPush. */
  protected readonly isPrivate = toSignal(this.form.controls.isPrivate.valueChanges, {
    initialValue: false,
  });

  readonly uploads = signal<UploadItem[]>([]);

  #counter = 0;

  readonly acceptedTypes = Object.keys(ALLOWED_TYPES).join(',');
  readonly maxFileSize = 10 * 1000 * 1000; // 10 MB — лимит на бэкенде

  ngOnInit(): void {
    this.#title.setTitle('Gallery form — self-pins');
    const id = this.#route.snapshot.paramMap.get('id');
    if (id) {
      this.galleryId = id;
      this.#load(id);
    }

    this.#syncPinValidators();
    this.form.controls.isPrivate.valueChanges
      .pipe(takeUntilDestroyed(this.#destroyRef))
      .subscribe(() => this.#syncPinValidators());

    this.form.controls.files.valueChanges
      .pipe(takeUntilDestroyed(this.#destroyRef))
      .subscribe((files) => this.#enqueueFiles(files));
  }

  /**
   * Условная валидация PIN: при создании приватной галереи PIN обязателен (ровно 4 цифры);
   * при редактировании пустой PIN = «не менять», непустой обязан быть 4 цифрами.
   * Публичная галерея: PIN очищается и не валидируется — скрытое поле не блокирует Save.
   */
  #syncPinValidators(): void {
    const pin = this.form.controls.pinCode;
    if (!this.form.controls.isPrivate.value) {
      pin.setValidators(null);
      pin.reset('', { emitEvent: false });
      return;
    }
    pin.setValidators(
      this.galleryId === null
        ? [Validators.required, Validators.pattern(PIN_PATTERN)]
        : [Validators.pattern(PIN_PATTERN)],
    );
    pin.updateValueAndValidity();
  }

  #load(id: string): void {
    this.loading.set(true);
    this.#galleryService
      .get(id)
      .pipe(
        finalize(() => this.loading.set(false)),
        takeUntilDestroyed(this.#destroyRef),
      )
      .subscribe({
        next: (gallery) => {
          this.form.patchValue({
            title: gallery.title,
            description: gallery.description ?? '',
            isPrivate: gallery.isPrivate,
          });
        },
        error: () => this.error.set(true),
      });
  }

  /** Отбор файлов при создании: фильтр по типу и размеру; в режиме edit — недоступно. */
  #enqueueFiles(files: readonly File[]): void {
    if (this.galleryId === null && !this.created()) {
      for (const file of files) {
        if (!ALLOWED_TYPES[file.type] || file.size > this.maxFileSize) continue;
        this.uploads.update((current) => [
          ...current,
          new UploadItem(`upload-${++this.#counter}`, file),
        ]);
      }
    }
    // Контрол — только источник файлов: очищаем всегда, в т.ч. на игнорируемом выборе.
    this.form.controls.files.reset([], { emitEvent: false });
  }

  removeUpload(item: UploadItem): void {
    if (item.state() === 'uploading') return;
    this.uploads.update((current) => current.filter((entry) => entry !== item));
    if (item.state() === 'error') {
      this.failedUploads.update((count) => Math.max(0, count - 1));
    }
  }

  save(): void {
    if (this.form.invalid || this.saving() || this.created()) return;

    this.saving.set(true);
    this.error.set(false);
    const { title, description, isPrivate, pinCode } = this.form.getRawValue();
    const base = {
      title: title.trim(),
      description: description.trim() || undefined,
      isPrivate,
    };
    // Пустое поле PIN = не менять (только при редактировании); публичной галерее PIN не нужен.
    const pin = isPrivate && PIN_PATTERN.test(pinCode) ? pinCode : undefined;
    const request$ =
      this.galleryId !== null
        ? this.#galleryService.update(this.galleryId, {
            ...base,
            pinCode: pin,
          } satisfies UpdateGalleryRequest)
        : this.#galleryService.create({
            ...base,
            pinCode: pin,
          } satisfies CreateGalleryRequest);

    request$.pipe(takeUntilDestroyed(this.#destroyRef)).subscribe({
      next: (gallery) => {
        if (this.galleryId !== null) {
          this.#router.navigate(['/admin/galleries']);
          return;
        }
        // Галерея создана: фиксируем id (дубли исключены), затем грузим выбранные фото.
        this.createdGalleryId.set(gallery.id);
        this.created.set(true);
        // Инпут файлов блокируется через disabled-состояние контрола (host-binding tuiInputFiles).
        this.form.controls.files.disable({ emitEvent: false });
        this.#uploadAll(gallery.id);
      },
      error: () => {
        this.saving.set(false);
        this.error.set(true);
      },
    });
  }

  /** Последовательная загрузка очереди; ошибка одного файла не прерывает остальные. */
  #uploadAll(galleryId: string): void {
    const items = this.uploads();
    if (items.length === 0) {
      this.#router.navigate(['/admin/galleries', galleryId]);
      return;
    }

    from(items)
      .pipe(
        concatMap((item) => this.#uploadOne(galleryId, item)),
        finalize(() => {
          this.saving.set(false);
          // Часть фото не загрузилась — остаёмся на форме с предупреждением.
          if (this.failedUploads() === 0) {
            this.#router.navigate(['/admin/galleries', galleryId]);
          }
        }),
        takeUntilDestroyed(this.#destroyRef),
      )
      .subscribe();
  }

  /** presign → PUT с прогрессом → commit; catchError помечает файл и продолжается. */
  #uploadOne(galleryId: string, item: UploadItem): Observable<void> {
    return this.#photoService.presign(item.file.type).pipe(
      concatMap(({ uploadUrl, key }) =>
        this.#photoService.uploadToPresigned(uploadUrl, item.file).pipe(
          tap((progress) =>
            item.progress.set(
              progress.total > 0 ? Math.round((progress.loaded / progress.total) * 100) : 100,
            ),
          ),
          // commit — ровно один раз: пропускаем только финальное событие загрузки.
          filter((progress) => progress.done),
          concatMap(() => this.#photoService.commit(galleryId, key)),
        ),
      ),
      tap(() => item.state.set('done')),
      mapTo(undefined),
      catchError(() => {
        item.state.set('error');
        this.failedUploads.update((count) => count + 1);
        return of(undefined);
      }),
    );
  }
}
