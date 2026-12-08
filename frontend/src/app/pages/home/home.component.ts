import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  OnInit,
  afterNextRender,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Title } from '@angular/platform-browser';
import { RouterLink } from '@angular/router';
import { TuiLoader } from '@taiga-ui/core';
import { Subject, map, switchMap } from 'rxjs';

import { GalleryCard } from '../../entities/gallery/gallery.model';
import { GalleryService } from '../../entities/gallery/gallery.service';
import { TaigaUiModule } from '../../shared/taiga.module';

interface PageRequest {
  cursor: string | null;
  first: boolean;
}

@Component({
  selector: 'app-home',
  imports: [RouterLink, TuiLoader, TaigaUiModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './home.component.html',
  styleUrl: './home.component.scss',
})
export class Home implements OnInit {
  readonly #galleryService = inject(GalleryService);
  readonly #title = inject(Title);
  readonly #destroyRef = inject(DestroyRef);

  readonly sentinel = viewChild.required<ElementRef<HTMLElement>>('sentinel');
  #observer: IntersectionObserver | null = null;

  readonly cards = signal<GalleryCard[]>([]);
  readonly loading = signal(true);
  readonly loadingMore = signal(false);
  readonly error = signal(false);

  readonly #cursor = signal<string | null>(null);
  readonly #loadingFeed = signal(false);

  /** Запрос страницы: курсор + признак «первая» (заменить ленту vs дописать). */
  readonly #page$ = new Subject<PageRequest>();

  ngOnInit(): void {
    this.#title.setTitle('self-pins');
    this.#page$
      .pipe(
        switchMap((req) =>
          this.#galleryService.cards(req.cursor ?? undefined).pipe(map((feed) => ({ req, feed }))),
        ),
        takeUntilDestroyed(this.#destroyRef),
      )
      .subscribe({
        next: ({ req, feed }) => {
          this.cards.update((prev) => (req.first ? feed.items : [...prev, ...feed.items]));
          this.#cursor.set(feed.nextCursor);
          this.#loadingFeed.set(false);
          this.loading.set(false);
          this.loadingMore.set(false);
        },
        error: () => {
          this.#loadingFeed.set(false);
          this.loadingMore.set(false);
          this.loading.set(false);
          this.error.set(true);
        },
      });

    this.#page$.next({ cursor: null, first: true }); // первая страница
  }

  /** IntersectionObserver только в браузере, после гидрации. */
  constructor() {
    afterNextRender(() => this.#setupInfiniteScroll());
  }

  #setupInfiniteScroll(): void {
    if (typeof IntersectionObserver === 'undefined') return;
    this.#observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) this.#loadMore();
      },
      { rootMargin: '400px' },
    );
    this.#observer.observe(this.sentinel().nativeElement);
    this.#destroyRef.onDestroy(() => this.#observer?.disconnect());
  }

  #loadMore(): void {
    const cursor = this.#cursor();
    if (this.#loadingFeed() || !cursor) return;
    this.#loadingFeed.set(true);
    this.loadingMore.set(true);
    this.#page$.next({ cursor, first: false });
  }
}
