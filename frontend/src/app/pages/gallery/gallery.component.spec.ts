import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, ParamMap, convertToParamMap, provideRouter } from '@angular/router';
import { provideTaiga } from '@taiga-ui/core';
import { Subject } from 'rxjs';

import { Gallery } from '../../entities/gallery/gallery.model';
import { Photo } from '../../entities/photo/photo.model';
import { GalleryPage } from './gallery.component';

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

const privateGallery: Gallery = {
  id: 'g1',
  slug: 'secret',
  title: 'Private',
  description: null,
  isPrivate: true,
  hasPinCode: true,
  hasAccess: false,
  coverPhotoId: null,
  createdAt: '2026-01-01T00:00:00Z',
};

describe('GalleryPage (PIN form)', () => {
  /** paramMap как Subject: эмитим slug после ngOnInit, когда цепочка уже подписана. */
  let params$: Subject<ParamMap>;

  beforeEach(async () => {
    params$ = new Subject<ParamMap>();
    await TestBed.configureTestingModule({
      imports: [GalleryPage],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideTaiga(),
        { provide: ActivatedRoute, useValue: { paramMap: params$ } },
      ],
    }).compileComponents();
  });

  function create() {
    const fixture = TestBed.createComponent(GalleryPage);
    const httpMock = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    params$.next(convertToParamMap({ slug: 'secret' }));
    httpMock.expectOne('/api/galleries/secret').flush(privateGallery);
    fixture.detectChanges();
    return { fixture, httpMock, form: fixture.componentInstance['form'] };
  }

  it('shows the PIN form for a private gallery without access', () => {
    const { fixture } = create();

    expect(fixture.componentInstance.showPinForm()).toBe(true);
    expect(fixture.nativeElement.querySelector('form')).not.toBeNull();
  });

  it('PIN is invalid until it is exactly 4 digits', () => {
    const { fixture, form } = create();

    expect(form.invalid).toBe(true);
    for (const bad of ['', '1', '123', '12345', 'abcd']) {
      form.controls.pinCode.setValue(bad);
      expect(form.invalid).toBe(true);
    }

    form.controls.pinCode.setValue('1234');
    expect(form.valid).toBe(true);

    fixture.detectChanges();
    const button = fixture.nativeElement.querySelector(
      'button[type="submit"]',
    ) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
  });

  it('submits via ngSubmit (Enter), requests access and resets the form', () => {
    const { fixture, httpMock, form } = create();

    form.controls.pinCode.setValue('1234');
    fixture.detectChanges();

    const formEl = fixture.nativeElement.querySelector('form') as HTMLFormElement;
    formEl.dispatchEvent(new Event('submit'));

    const access = httpMock.expectOne('/api/galleries/secret/access');
    expect(access.request.body).toEqual({ pinCode: '1234' });
    access.flush({ granted: true });

    expect(form.getRawValue().pinCode).toBe('');

    // После успеха перезагружаются метаданные (hasAccess=true) и подтягиваются фото.
    httpMock.expectOne('/api/galleries/secret').flush({ ...privateGallery, hasAccess: true });
    httpMock.expectOne('/api/galleries/secret/photos').flush([]);
    fixture.detectChanges();

    expect(fixture.componentInstance.showPinForm()).toBe(false);
  });

  it('wrong PIN sets accessError and keeps the form', () => {
    const { fixture, httpMock, form } = create();

    form.controls.pinCode.setValue('0000');
    fixture.detectChanges();

    const formEl = fixture.nativeElement.querySelector('form') as HTMLFormElement;
    formEl.dispatchEvent(new Event('submit'));

    httpMock
      .expectOne('/api/galleries/secret/access')
      .flush({ granted: false }, { status: 403, statusText: 'Forbidden' });

    expect(fixture.componentInstance.accessError()).toBe(true);
    expect(fixture.componentInstance.accessPending()).toBe(false);
    expect(fixture.componentInstance.showPinForm()).toBe(true);
  });
});

describe('GalleryPage (photo grid)', () => {
  let params$: Subject<ParamMap>;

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

  const photos: Photo[] = [
    {
      id: 'p1',
      galleryId: 'g1',
      gallerySlug: 'summer',
      originalUrl: '/api/media/photos/p1.webp',
      thumbUrl: '/api/media/photos/p1-thumb.webp',
      width: 960,
      height: 1280,
      createdAt: '2026-01-01T00:00:00Z',
    },
    {
      id: 'p2',
      galleryId: 'g1',
      gallerySlug: 'summer',
      originalUrl: '/api/media/photos/p2.webp',
      thumbUrl: '/api/media/photos/p2-thumb.webp',
      width: 1280,
      height: 960,
      createdAt: '2026-01-02T00:00:00Z',
    },
  ];

  beforeEach(async () => {
    params$ = new Subject<ParamMap>();
    await TestBed.configureTestingModule({
      imports: [GalleryPage],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideTaiga(),
        { provide: ActivatedRoute, useValue: { paramMap: params$ } },
      ],
    }).compileComponents();
  });

  function create() {
    const fixture = TestBed.createComponent(GalleryPage);
    const httpMock = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    params$.next(convertToParamMap({ slug: 'summer' }));
    httpMock.expectOne('/api/galleries/summer').flush(publicGallery);
    httpMock.expectOne('/api/galleries/summer/photos').flush(photos);
    fixture.detectChanges();
    return { fixture, httpMock };
  }

  it('grid links point to the photo page, not a fragment', () => {
    const { fixture } = create();

    const links = Array.from(
      fixture.nativeElement.querySelectorAll('a.photo-item'),
    ) as HTMLAnchorElement[];
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '/gallery/summer/photo/p1',
      '/gallery/summer/photo/p2',
    ]);
  });

  it('thumbnails use thumbUrl without original width/height attributes', () => {
    const { fixture } = create();

    const images = Array.from(
      fixture.nativeElement.querySelectorAll('.photo-grid img'),
    ) as HTMLImageElement[];
    expect(images.map((img) => img.getAttribute('src'))).toEqual([
      photos[0].thumbUrl,
      photos[1].thumbUrl,
    ]);
    for (const img of images) {
      expect(img.getAttribute('width')).toBeNull();
      expect(img.getAttribute('height')).toBeNull();
      expect(img.getAttribute('alt')).toBe('Summer');
      expect(img.getAttribute('loading')).toBe('lazy');
    }
  });
});
