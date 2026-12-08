import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { CdkDragDrop } from '@angular/cdk/drag-drop';
import { provideTaiga } from '@taiga-ui/core';

import { Gallery } from '../../entities/gallery/gallery.model';
import { AdminGalleries } from './galleries.component';

/** Тестовая среда не реализует matchMedia — нужен для TUI_DARK_MODE. */
beforeAll(() => {
  if (!window.matchMedia) {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: (query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      }),
    });
  }
});

function gallery(id: string, isPrivate = false): Gallery {
  return {
    id,
    slug: `slug-${id}`,
    title: `Gallery ${id}`,
    description: null,
    isPrivate,
    hasPinCode: isPrivate,
    hasAccess: true,
    coverPhotoId: null,
    createdAt: '2026-01-01T00:00:00Z',
  };
}

const galleries = [gallery('g1'), gallery('g2', true), gallery('g3')];

describe('AdminGalleries (drag-and-drop order)', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [AdminGalleries],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideTaiga(),
      ],
    }).compileComponents();
  });

  function create() {
    const fixture = TestBed.createComponent(AdminGalleries);
    const httpMock = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    httpMock.expectOne('/api/admin/galleries').flush(galleries);
    fixture.detectChanges();
    return { fixture, httpMock };
  }

  it('renders rows as links with a private badge and drag handles', () => {
    const { fixture } = create();

    const links = fixture.nativeElement.querySelectorAll('.gallery-link');
    expect(links.length).toBe(3);
    expect(links[0].getAttribute('href')).toBe('/admin/galleries/g1');
    expect(fixture.nativeElement.querySelectorAll('.drag-handle').length).toBe(3);
    expect(fixture.nativeElement.textContent).toContain('Private');
  });

  it('drop reorders optimistically and PUTs /order with the new id order', () => {
    const { fixture, httpMock } = create();

    fixture.componentInstance.drop({ previousIndex: 0, currentIndex: 2 } as CdkDragDrop<Gallery[]>);

    // Оптимистичный порядок до ответа сервера
    expect(fixture.componentInstance.galleries().map((g) => g.id)).toEqual(['g2', 'g3', 'g1']);

    const req = httpMock.expectOne('/api/admin/galleries/order');
    expect(req.request.method).toBe('PUT');
    expect(req.request.body).toEqual({ ids: ['g2', 'g3', 'g1'] });
    req.flush(null, { status: 204, statusText: 'No Content' });

    expect(fixture.componentInstance.galleries().map((g) => g.id)).toEqual(['g2', 'g3', 'g1']);
    expect(fixture.componentInstance.reorderError()).toBe(false);
  });

  it('rolls the order back and notifies when PUT /order fails', () => {
    const { fixture, httpMock } = create();

    fixture.componentInstance.drop({ previousIndex: 2, currentIndex: 0 } as CdkDragDrop<Gallery[]>);
    httpMock
      .expectOne('/api/admin/galleries/order')
      .flush({ error: 'boom' }, { status: 400, statusText: 'Bad Request' });
    fixture.detectChanges();

    expect(fixture.componentInstance.galleries().map((g) => g.id)).toEqual(['g1', 'g2', 'g3']);
    expect(fixture.componentInstance.reorderError()).toBe(true);
    expect(fixture.nativeElement.textContent).toContain('Failed to save the order');
  });

  it('ignores a drop onto the same position', () => {
    const { fixture, httpMock } = create();

    fixture.componentInstance.drop({ previousIndex: 1, currentIndex: 1 } as CdkDragDrop<Gallery[]>);

    httpMock.expectNone('/api/admin/galleries/order');
    expect(fixture.componentInstance.galleries().map((g) => g.id)).toEqual(['g1', 'g2', 'g3']);
  });

  it('serializes saves: a failed first drop does not clobber a newer successful order', () => {
    const { fixture, httpMock } = create();

    // Два быстрых drop: [g2,g3,g1], затем [g3,g2,g1]
    fixture.componentInstance.drop({ previousIndex: 0, currentIndex: 2 } as CdkDragDrop<Gallery[]>);
    fixture.componentInstance.drop({ previousIndex: 0, currentIndex: 1 } as CdkDragDrop<Gallery[]>);

    // concatMap: второй PUT не отправлен, пока первый in-flight
    const first = httpMock.expectOne('/api/admin/galleries/order');
    expect(first.request.body).toEqual({ ids: ['g2', 'g3', 'g1'] });
    httpMock.expectNone('/api/admin/galleries/order');

    first.flush({ error: 'boom' }, { status: 400, statusText: 'Bad Request' });

    // Ошибка устаревшего запроса не откатывает более новый порядок
    expect(fixture.componentInstance.galleries().map((g) => g.id)).toEqual(['g3', 'g2', 'g1']);
    expect(fixture.componentInstance.reorderError()).toBe(false);

    const second = httpMock.expectOne('/api/admin/galleries/order');
    expect(second.request.body).toEqual({ ids: ['g3', 'g2', 'g1'] });
    second.flush(null, { status: 204, statusText: 'No Content' });

    expect(fixture.componentInstance.galleries().map((g) => g.id)).toEqual(['g3', 'g2', 'g1']);
    expect(fixture.componentInstance.reorderError()).toBe(false);
  });

  it('rolls back to the last confirmed order when all queued saves fail', () => {
    const { fixture, httpMock } = create();

    fixture.componentInstance.drop({ previousIndex: 0, currentIndex: 2 } as CdkDragDrop<Gallery[]>);
    fixture.componentInstance.drop({ previousIndex: 0, currentIndex: 1 } as CdkDragDrop<Gallery[]>);

    httpMock
      .expectOne('/api/admin/galleries/order')
      .flush({ error: 'boom' }, { status: 400, statusText: 'Bad Request' });
    httpMock
      .expectOne('/api/admin/galleries/order')
      .flush({ error: 'boom' }, { status: 400, statusText: 'Bad Request' });
    fixture.detectChanges();

    // Откат к подтверждённому исходному порядку, а не к промежуточному оптимистичному
    expect(fixture.componentInstance.galleries().map((g) => g.id)).toEqual(['g1', 'g2', 'g3']);
    expect(fixture.componentInstance.reorderError()).toBe(true);
  });
});
