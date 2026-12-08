import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Meta, Title } from '@angular/platform-browser';
import { ActivatedRoute, ParamMap, convertToParamMap, provideRouter } from '@angular/router';
import { provideTaiga } from '@taiga-ui/core';
import { BehaviorSubject } from 'rxjs';

import { Gallery } from '../../entities/gallery/gallery.model';
import { Photo } from '../../entities/photo/photo.model';
import { PhotoPage } from './photo-page.component';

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

const publicGallery: Gallery = {
  id: 'g1',
  slug: 'summer',
  title: 'Summer',
  description: null,
  isPrivate: false,
  hasPinCode: false,
  hasAccess: true,
  coverPhotoId: null,
  createdAt: '2026-01-01T00:00:00Z',
};

const privateGallery: Gallery = {
  ...publicGallery,
  slug: 'secret',
  title: 'Private',
  isPrivate: true,
  hasPinCode: true,
  hasAccess: false,
};

const photo: Photo = {
  id: 'p1',
  galleryId: 'g1',
  gallerySlug: 'summer',
  originalUrl: '/api/media/photos/p1.webp',
  thumbUrl: '/api/media/photos/p1-thumb.webp',
  width: 960,
  height: 1280,
  createdAt: '2026-01-01T00:00:00Z',
};

describe('PhotoPage', () => {
  /**
   * paramMap как BehaviorSubject: реплеит текущее значение синхронно при подписке
   * в ngOnInit — воспроизводит реальное поведение роутера (урок M5).
   */
  let params$: BehaviorSubject<ParamMap>;

  beforeEach(async () => {
    params$ = new BehaviorSubject<ParamMap>(convertToParamMap({ slug: 'summer', photoId: 'p1' }));
    await TestBed.configureTestingModule({
      imports: [PhotoPage],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideTaiga(),
        { provide: ActivatedRoute, useValue: { paramMap: params$ } },
      ],
    }).compileComponents();
  });

  function create(slug = 'summer', photoId = 'p1') {
    params$.next(convertToParamMap({ slug, photoId }));
    const fixture = TestBed.createComponent(PhotoPage);
    const httpMock = TestBed.inject(HttpTestingController);
    // Первая эмиссия paramMap происходит синхронно внутри detectChanges (ngOnInit).
    fixture.detectChanges();
    return { fixture, httpMock };
  }

  function flushGallery(httpMock: HttpTestingController, gallery: Gallery | null = publicGallery) {
    const request = httpMock.expectOne(`/api/galleries/${gallery?.slug ?? 'summer'}`);
    if (gallery) {
      request.flush(gallery);
    } else {
      request.flush(null, { status: 404, statusText: 'Not Found' });
    }
  }

  it('shows loader while loading, then the original image', () => {
    const { fixture, httpMock } = create();

    expect(fixture.nativeElement.querySelector('tui-loader')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('.original img')).toBeNull();

    flushGallery(httpMock);
    httpMock.expectOne('/api/galleries/summer/photos').flush([photo]);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('tui-loader')).toBeNull();
    const img = fixture.nativeElement.querySelector('.original img') as HTMLImageElement;
    expect(img.getAttribute('src')).toBe(photo.originalUrl);
    expect(img.getAttribute('alt')).toBe('Summer');
  });

  it('back link points to the gallery page', () => {
    const { fixture, httpMock } = create();
    flushGallery(httpMock);
    httpMock.expectOne('/api/galleries/summer/photos').flush([photo]);
    fixture.detectChanges();

    const back = fixture.nativeElement.querySelector('a.back-link') as HTMLAnchorElement;
    expect(back.getAttribute('href')).toBe('/gallery/summer');
  });

  it('sets the document title from the gallery', () => {
    const { fixture, httpMock } = create();
    flushGallery(httpMock);
    httpMock.expectOne('/api/galleries/summer/photos').flush([photo]);
    fixture.detectChanges();

    expect(TestBed.inject(Title).getTitle()).toBe('Summer');
    expect(TestBed.inject(Meta).getTag('name="robots"')).toBeNull();
  });

  it('shows not-found when the photo id is not in the gallery', () => {
    const { fixture, httpMock } = create('summer', 'missing');
    flushGallery(httpMock);
    httpMock.expectOne('/api/galleries/summer/photos').flush([photo]);
    fixture.detectChanges();

    expect(fixture.componentInstance.photo()).toBeNull();
    expect(fixture.nativeElement.querySelector('.original img')).toBeNull();
    expect(fixture.nativeElement.textContent).toContain('Photo not found');
  });

  it('shows not-found when the gallery does not exist (404)', () => {
    const { fixture, httpMock } = create();
    flushGallery(httpMock, null);
    httpMock
      .expectOne('/api/galleries/summer/photos')
      .flush(null, { status: 404, statusText: 'Not Found' });
    fixture.detectChanges();

    expect(fixture.componentInstance.loading()).toBe(false);
    expect(fixture.nativeElement.querySelector('.original img')).toBeNull();
    expect(fixture.nativeElement.textContent).toContain('Photo not found');
    // Ссылка назад остаётся даже без метаданных галереи.
    const back = fixture.nativeElement.querySelector('a.back-link') as HTMLAnchorElement;
    expect(back.getAttribute('href')).toBe('/gallery/summer');
  });

  it('shows not-found when photos fail with a non-403 error', () => {
    const { fixture, httpMock } = create();
    flushGallery(httpMock);
    httpMock
      .expectOne('/api/galleries/summer/photos')
      .flush(null, { status: 500, statusText: 'Server Error' });
    fixture.detectChanges();

    expect(fixture.componentInstance.accessDenied()).toBe(false);
    expect(fixture.nativeElement.textContent).toContain('Photo not found');
  });

  it('shows access-denied with a back link on 403 for a private gallery', () => {
    const { fixture, httpMock } = create('secret');
    flushGallery(httpMock, privateGallery);
    httpMock
      .expectOne('/api/galleries/secret/photos')
      .flush(null, { status: 403, statusText: 'Forbidden' });
    fixture.detectChanges();

    expect(fixture.componentInstance.accessDenied()).toBe(true);
    expect(fixture.nativeElement.querySelector('.original img')).toBeNull();
    expect(fixture.nativeElement.textContent).toContain('private gallery');
    const back = fixture.nativeElement.querySelector('a.back-link') as HTMLAnchorElement;
    expect(back.getAttribute('href')).toBe('/gallery/secret');
  });

  it('adds robots noindex for a private gallery', () => {
    const { fixture, httpMock } = create('secret');
    flushGallery(httpMock, privateGallery);
    httpMock
      .expectOne('/api/galleries/secret/photos')
      .flush(null, { status: 403, statusText: 'Forbidden' });
    fixture.detectChanges();

    expect(TestBed.inject(Title).getTitle()).toBe('Private');
    expect(TestBed.inject(Meta).getTag('name="robots"')?.content).toBe('noindex, nofollow');
  });

  it('re-emission of params resets state and loads the new photo', () => {
    const { fixture, httpMock } = create('secret');
    flushGallery(httpMock, privateGallery);
    httpMock
      .expectOne('/api/galleries/secret/photos')
      .flush(null, { status: 403, statusText: 'Forbidden' });
    fixture.detectChanges();
    expect(fixture.componentInstance.accessDenied()).toBe(true);

    params$.next(convertToParamMap({ slug: 'summer', photoId: 'p1' }));

    // Сброс состояний происходит синхронно в switchMap, до ответа сервера.
    const component = fixture.componentInstance;
    expect(component.loading()).toBe(true);
    expect(component.photo()).toBeNull();
    expect(component.gallery()).toBeNull();
    expect(component.accessDenied()).toBe(false);
    expect(component.slug()).toBe('summer');

    flushGallery(httpMock);
    httpMock.expectOne('/api/galleries/summer/photos').flush([photo]);
    fixture.detectChanges();

    expect(component.loading()).toBe(false);
    expect(component.accessDenied()).toBe(false);
    const img = fixture.nativeElement.querySelector('.original img') as HTMLImageElement;
    expect(img.getAttribute('src')).toBe(photo.originalUrl);
  });

  it('re-emission to a missing gallery clears title and robots (no sticky meta)', () => {
    const { fixture, httpMock } = create('secret');
    flushGallery(httpMock, privateGallery);
    httpMock
      .expectOne('/api/galleries/secret/photos')
      .flush(null, { status: 403, statusText: 'Forbidden' });
    fixture.detectChanges();
    expect(TestBed.inject(Meta).getTag('name="robots"')).not.toBeNull();
    expect(TestBed.inject(Title).getTitle()).toBe('Private');

    params$.next(convertToParamMap({ slug: 'ghost', photoId: 'p1' }));
    httpMock
      .expectOne('/api/galleries/ghost')
      .flush(null, { status: 404, statusText: 'Not Found' });
    httpMock
      .expectOne('/api/galleries/ghost/photos')
      .flush(null, { status: 404, statusText: 'Not Found' });
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Photo not found');
    expect(TestBed.inject(Title).getTitle()).toBe('self-pins — photography portfolio');
    expect(TestBed.inject(Meta).getTag('name="robots"')).toBeNull();
  });

  it('removes robots noindex when navigating from private to public', () => {
    const { fixture, httpMock } = create('secret');
    flushGallery(httpMock, privateGallery);
    httpMock
      .expectOne('/api/galleries/secret/photos')
      .flush(null, { status: 403, statusText: 'Forbidden' });
    fixture.detectChanges();
    expect(TestBed.inject(Meta).getTag('name="robots"')?.content).toBe('noindex, nofollow');

    params$.next(convertToParamMap({ slug: 'summer', photoId: 'p1' }));
    flushGallery(httpMock);
    httpMock.expectOne('/api/galleries/summer/photos').flush([photo]);
    fixture.detectChanges();

    expect(TestBed.inject(Meta).getTag('name="robots"')).toBeNull();
    expect(TestBed.inject(Title).getTitle()).toBe('Summer');
  });
});
