import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  OnInit,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Meta, Title } from '@angular/platform-browser';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { TuiLoader } from '@taiga-ui/core';
import { catchError, forkJoin, map, of, switchMap } from 'rxjs';

import { Gallery } from '../../entities/gallery/gallery.model';
import { GalleryService } from '../../entities/gallery/gallery.service';
import { Photo } from '../../entities/photo/photo.model';
import { TaigaUiModule } from '../../shared/taiga.module';

/** Результат загрузки фото: список, 403 (приватная без PIN-куки) или прочая ошибка. */
type PhotosLoad = Photo[] | 'denied' | null;

@Component({
  selector: 'app-photo-page',
  imports: [RouterLink, TuiLoader, TaigaUiModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './photo-page.component.html',
  styleUrl: './photo-page.component.scss',
})
export class PhotoPage implements OnInit {
  readonly #route = inject(ActivatedRoute);
  readonly #galleryService = inject(GalleryService);
  readonly #title = inject(Title);
  readonly #meta = inject(Meta);
  readonly #destroyRef = inject(DestroyRef);

  readonly slug = signal('');
  readonly gallery = signal<Gallery | null>(null);
  readonly photo = signal<Photo | null>(null);
  readonly loading = signal(true);
  readonly accessDenied = signal(false);

  ngOnInit(): void {
    // Одна цепочка от paramMap (эмитит синхронно) — без промежуточного Subject,
    // чтобы первая эмиссия не потерялась (урок M5).
    this.#route.paramMap
      .pipe(
        map((params) => ({
          slug: params.get('slug') ?? '',
          photoId: params.get('photoId') ?? '',
        })),
        switchMap(({ slug, photoId }) => {
          this.slug.set(slug);
          this.gallery.set(null);
          this.photo.set(null);
          this.loading.set(true);
          this.accessDenied.set(false);
          // not-found не должен наследовать title/noindex предыдущей галереи.
          this.#title.setTitle('self-pins — photography portfolio');
          this.#meta.removeTag('name="robots"');
          // bySlug и photos не валят друг друга: ошибки каждого потока → null/'denied'.
          return forkJoin({
            gallery: this.#galleryService.bySlug(slug).pipe(catchError(() => of(null))),
            photos: this.#galleryService
              .photos(slug)
              .pipe(
                catchError((error: HttpErrorResponse) =>
                  of<PhotosLoad>(error.status === 403 ? 'denied' : null),
                ),
              ),
          }).pipe(map((result) => ({ ...result, photoId })));
        }),
        takeUntilDestroyed(this.#destroyRef),
      )
      .subscribe(({ gallery, photos, photoId }) => {
        this.loading.set(false);
        if (!gallery) {
          return; // галерея не найдена/недоступна → not-found в шаблоне
        }
        this.gallery.set(gallery);
        this.#applyMeta(gallery);
        if (photos === 'denied') {
          this.accessDenied.set(true);
          return;
        }
        this.photo.set(photos?.find((photo) => photo.id === photoId) ?? null);
      });
  }

  #applyMeta(gallery: Gallery): void {
    this.#title.setTitle(gallery.title);
    this.#meta.removeTag('name="robots"');
    if (gallery.isPrivate) {
      this.#meta.addTag({ name: 'robots', content: 'noindex, nofollow' });
    }
  }
}
