import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  OnInit,
  computed,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { Meta, Title } from '@angular/platform-browser';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { TuiLoader } from '@taiga-ui/core';
import { Subject, switchMap } from 'rxjs';

import { Gallery } from '../../entities/gallery/gallery.model';
import { GalleryService } from '../../entities/gallery/gallery.service';
import { Photo } from '../../entities/photo/photo.model';
import { TaigaUiModule } from '../../shared/taiga.module';

@Component({
  selector: 'app-gallery',
  imports: [RouterLink, ReactiveFormsModule, TuiLoader, TaigaUiModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './gallery.component.html',
  styleUrl: './gallery.component.scss',
})
export class GalleryPage implements OnInit {
  readonly #route = inject(ActivatedRoute);
  readonly #galleryService = inject(GalleryService);
  readonly #title = inject(Title);
  readonly #meta = inject(Meta);
  readonly #destroyRef = inject(DestroyRef);

  readonly gallery = signal<Gallery | null>(null);
  readonly photos = signal<Photo[]>([]);
  readonly loading = signal(true);
  readonly loadError = signal(false);
  readonly accessPending = signal(false);
  readonly accessError = signal(false);

  protected readonly form = new FormGroup({
    pinCode: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.pattern(/^\d{4}$/)],
    }),
  });

  readonly showPinForm = computed(
    () => this.gallery() !== null && this.gallery()!.isPrivate && !this.gallery()!.hasAccess,
  );

  /** Slug — триггер цепочки: метаданные → (если доступ есть) фото. */
  readonly #slug$ = new Subject<string>();

  ngOnInit(): void {
    // Сначала подписка на цепочку slug$, и только потом — на paramMap.
    // paramMap (BehaviorSubject) эмитит синхронно при подписке: если подписаться
    // на него раньше, первый slug уйдёт в #slug$ до появления подписчика и
    // потеряется (Subject не реплеит) → bySlug не вызовется → вечный loader.
    this.#slug$
      .pipe(
        switchMap((slug) => this.#galleryService.bySlug(slug)),
        takeUntilDestroyed(this.#destroyRef),
      )
      .subscribe({
        next: (gallery) => {
          this.gallery.set(gallery);
          this.loading.set(false);
          this.#applyMeta(gallery);
          if (!this.showPinForm()) {
            this.#fetchPhotos(gallery.slug);
          }
        },
        error: () => {
          this.gallery.set(null);
          this.loadError.set(true);
          this.loading.set(false);
        },
      });

    this.#route.paramMap.pipe(takeUntilDestroyed(this.#destroyRef)).subscribe((params) => {
      const slug = params.get('slug');
      if (slug) this.#slug$.next(slug);
    });
  }

  /** Результат фото — в сигнал; при ошибке остаётся пустая сетка. */
  #fetchPhotos(slug: string): void {
    this.#galleryService
      .photos(slug)
      .pipe(takeUntilDestroyed(this.#destroyRef))
      .subscribe({
        next: (photos) => this.photos.set(photos),
        error: () => this.photos.set([]),
      });
  }

  #applyMeta(gallery: Gallery): void {
    this.#title.setTitle(gallery.title);
    if (gallery.isPrivate) {
      this.#meta.addTag({ name: 'robots', content: 'noindex, nofollow' });
    }
  }

  submitPin(): void {
    const slug = this.gallery()?.slug;
    if (!slug || this.form.invalid || this.accessPending()) return;
    this.accessPending.set(true);
    this.accessError.set(false);
    this.#galleryService
      .requestAccess(slug, this.form.getRawValue().pinCode)
      .pipe(takeUntilDestroyed(this.#destroyRef))
      .subscribe({
        next: () => {
          this.accessPending.set(false);
          this.form.reset();
          this.#slug$.next(slug); // перезагрузит метаданные (hasAccess=true) и подтянет фото
        },
        error: () => {
          this.accessPending.set(false);
          this.accessError.set(true);
        },
      });
  }
}
