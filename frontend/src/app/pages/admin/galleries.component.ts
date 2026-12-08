import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  OnInit,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Title } from '@angular/platform-browser';
import { RouterLink } from '@angular/router';
import {
  CdkDrag,
  CdkDragDrop,
  CdkDragHandle,
  CdkDropList,
  moveItemInArray,
} from '@angular/cdk/drag-drop';
import { TuiButton, TuiLoader } from '@taiga-ui/core';
import { EMPTY, Subject, concatMap, finalize, catchError, tap } from 'rxjs';

import { Gallery } from '../../entities/gallery/gallery.model';
import { GalleryService } from '../../entities/gallery/gallery.service';
import { TaigaUiModule } from '../../shared/taiga.module';

interface ReorderTask {
  version: number;
  ordered: Gallery[];
}

@Component({
  selector: 'app-admin-galleries',
  imports: [RouterLink, TuiButton, TuiLoader, TaigaUiModule, CdkDropList, CdkDrag, CdkDragHandle],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './galleries.component.html',
  styleUrl: './galleries.component.scss',
})
export class AdminGalleries implements OnInit {
  readonly #galleryService = inject(GalleryService);
  readonly #title = inject(Title);
  readonly #destroyRef = inject(DestroyRef);

  readonly galleries = signal<Gallery[]>([]);
  readonly loading = signal(true);
  readonly reorderError = signal(false);

  /** Последний подтверждённый сервером порядок — цель отката. */
  readonly #confirmed = signal<Gallery[]>([]);
  readonly #version = signal(0);

  /** Сохранения порядка serialized (concatMap): второй drop не обгоняет первый PUT. */
  readonly #reorder$ = new Subject<ReorderTask>();

  ngOnInit(): void {
    this.#title.setTitle('My galleries — self-pins');
    this.#galleryService
      .list()
      .pipe(
        finalize(() => this.loading.set(false)),
        takeUntilDestroyed(this.#destroyRef),
      )
      .subscribe({
        next: (galleries) => {
          this.galleries.set(galleries);
          this.#confirmed.set(galleries);
        },
        error: () => this.galleries.set([]),
      });

    this.#reorder$
      .pipe(
        concatMap((task) =>
          this.#galleryService.reorder(task.ordered.map((gallery) => gallery.id)).pipe(
            tap(() => this.#confirmed.set(task.ordered)),
            catchError(() => {
              // Откат только если это последний запрос: более новый drop
              // сам определит итоговый порядок (свой успех или свой откат).
              if (task.version === this.#version()) {
                this.galleries.set(this.#confirmed());
                this.reorderError.set(true);
              }
              return EMPTY;
            }),
          ),
        ),
        takeUntilDestroyed(this.#destroyRef),
      )
      .subscribe();
  }

  /** Drop: оптимистично меняем порядок и ставим сохранение в очередь. */
  drop(event: CdkDragDrop<Gallery[]>): void {
    if (event.previousIndex === event.currentIndex) return;
    const next = [...this.galleries()];
    moveItemInArray(next, event.previousIndex, event.currentIndex);
    this.galleries.set(next);
    this.reorderError.set(false);
    this.#version.update((version) => version + 1);
    this.#reorder$.next({ version: this.#version(), ordered: next });
  }
}
