import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { provideTaiga } from '@taiga-ui/core';
import { Subject } from 'rxjs';

import { Gallery } from '../../entities/gallery/gallery.model';
import { Photo } from '../../entities/photo/photo.model';
import { PhotoService, UploadProgress } from '../../entities/photo/photo.service';
import { GalleryPageAdmin } from './gallery-page.component';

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

const gallery: Gallery = {
  id: 'g1',
  slug: 'secret',
  title: 'Title',
  description: null,
  isPrivate: false,
  hasPinCode: false,
  hasAccess: true,
  coverPhotoId: null,
  createdAt: '2026-01-01T00:00:00Z',
};

function photo(id: string): Photo {
  return {
    id,
    galleryId: 'g1',
    gallerySlug: 'secret',
    originalUrl: `/api/media/photos/${id}.jpg`,
    thumbUrl: `/api/media/thumbs/${id}.jpg`,
    width: 300,
    height: 200,
    createdAt: '2026-01-01T00:00:00Z',
  };
}

describe('GalleryPageAdmin (file uploads)', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [GalleryPageAdmin],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideTaiga(),
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { paramMap: convertToParamMap({ id: 'g1' }) } },
        },
      ],
    }).compileComponents();
  });

  function create(photos: Photo[] = [], source: Gallery = gallery) {
    const fixture = TestBed.createComponent(GalleryPageAdmin);
    const httpMock = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    httpMock.expectOne('/api/admin/galleries/g1').flush(source);
    httpMock.expectOne('/api/galleries/secret/photos').flush(photos);
    fixture.detectChanges();
    return { fixture, httpMock, form: fixture.componentInstance['form'] };
  }

  it('files control enqueues only allowed files and resets itself', () => {
    const { fixture, httpMock, form } = create();

    const ok = new File(['x'], 'ok.jpg', { type: 'image/jpeg' });
    const wrongType = new File(['x'], 'doc.txt', { type: 'text/plain' });
    const tooBig = new File(['x'], 'big.png', { type: 'image/png' });
    Object.defineProperty(tooBig, 'size', { value: 11 * 1000 * 1000 });

    form.controls.files.setValue([ok, wrongType, tooBig]);

    const uploads = fixture.componentInstance.uploads();
    expect(uploads.length).toBe(1);
    expect(uploads[0].file).toBe(ok);
    expect(form.controls.files.value).toEqual([]);

    // Очередь сразу начинает загрузку: presign запрошен, элемент в состоянии uploading.
    const presign = httpMock.expectOne('/api/admin/photos/presign');
    expect(presign.request.body).toEqual({ contentType: 'image/jpeg' });
    expect(fixture.componentInstance.uploads()[0].state).toBe('uploading');
  });

  it('upload commits exactly once after multiple progress events', () => {
    const { fixture, httpMock, form } = create();
    const photoService = TestBed.inject(PhotoService);
    const file = new File(['x'], 'ok.jpg', { type: 'image/jpeg' });
    // PUT на presigned URL — реальный XHR; в тесте подменяем контролируемым observable.
    const progress$ = new Subject<UploadProgress>();
    const uploadSpy = vi
      .spyOn(photoService, 'uploadToPresigned')
      .mockReturnValue(progress$.asObservable());

    form.controls.files.setValue([file]);
    httpMock
      .expectOne('/api/admin/photos/presign')
      .flush({ uploadUrl: 'http://minio/a', key: 'k1' });

    // Прогресс обновляется на каждом событии; commit до done не уходит.
    progress$.next({ file, loaded: 1, total: 4, done: false });
    expect(fixture.componentInstance.uploads()[0].progress).toBe(25);
    httpMock.expectNone('/api/admin/photos/commit');
    progress$.next({ file, loaded: 2, total: 4, done: false });
    expect(fixture.componentInstance.uploads()[0].progress).toBe(50);
    httpMock.expectNone('/api/admin/photos/commit');

    progress$.next({ file, loaded: 4, total: 4, done: true });
    progress$.complete();
    const commit = httpMock.expectOne('/api/admin/photos/commit');
    expect(commit.request.body).toEqual({ galleryId: 'g1', key: 'k1' });
    commit.flush(photo('p1'));

    // Ровно один commit-запрос и ровно одно добавленное фото.
    expect(httpMock.match('/api/admin/photos/commit').length).toBe(0);
    httpMock.verify();
    expect(fixture.componentInstance.photos()).toEqual([photo('p1')]);
    expect(fixture.componentInstance.uploads()[0].state).toBe('done');

    uploadSpy.mockRestore();
  });

  it('removeUpload drops the item from the queue list', () => {
    const { fixture, form } = create();

    form.controls.files.setValue([new File(['x'], 'ok.jpg', { type: 'image/jpeg' })]);

    const item = fixture.componentInstance.uploads()[0];
    fixture.componentInstance.removeUpload(item);
    expect(fixture.componentInstance.uploads().length).toBe(0);
  });

  it('ignores oversized files entirely', () => {
    const { fixture, httpMock, form } = create();

    const tooBig = new File(['x'], 'big.jpg', { type: 'image/jpeg' });
    Object.defineProperty(tooBig, 'size', { value: 11 * 1000 * 1000 });

    form.controls.files.setValue([tooBig]);

    expect(fixture.componentInstance.uploads().length).toBe(0);
    httpMock.expectNone('/api/admin/photos/presign');
  });

  it('setCover sends PUT /cover and updates the gallery signal', () => {
    const { fixture, httpMock } = create([photo('p1'), photo('p2')]);

    const buttons = fixture.nativeElement.querySelectorAll('.photo-cover');
    expect(buttons.length).toBe(2);
    buttons[0].click();

    const req = httpMock.expectOne('/api/admin/galleries/g1/cover');
    expect(req.request.method).toBe('PUT');
    expect(req.request.body).toEqual({ coverPhotoId: 'p1' });
    req.flush({ ...gallery, coverPhotoId: 'p1' });
    fixture.detectChanges();

    expect(fixture.componentInstance.gallery()?.coverPhotoId).toBe('p1');
    // У обложечного фото — бейдж вместо кнопки, у второго — кнопка
    expect(fixture.nativeElement.querySelectorAll('.cover-badge').length).toBe(1);
    expect(fixture.nativeElement.querySelectorAll('.photo-cover').length).toBe(1);
  });

  it('shows the cover badge for the current cover photo', () => {
    const { fixture } = create([photo('p1'), photo('p2')], { ...gallery, coverPhotoId: 'p2' });

    const badges = fixture.nativeElement.querySelectorAll('.cover-badge');
    expect(badges.length).toBe(1);
    const tiles = fixture.nativeElement.querySelectorAll('.photo-tile');
    expect(tiles[1].classList.contains('photo-tile--cover')).toBe(true);
    expect(tiles[1].querySelector('.photo-cover')).toBeNull();
  });

  it('setCover error raises the coverError signal', () => {
    const { fixture, httpMock } = create([photo('p1')]);

    fixture.componentInstance.setCover(photo('p1'));
    httpMock
      .expectOne('/api/admin/galleries/g1/cover')
      .flush({ error: 'boom' }, { status: 400, statusText: 'Bad Request' });

    expect(fixture.componentInstance.coverError()).toBe(true);
    expect(fixture.componentInstance.gallery()?.coverPhotoId).toBeNull();
  });

  it('removing the cover photo clears coverPhotoId locally', () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const { fixture, httpMock } = create([photo('p1')], { ...gallery, coverPhotoId: 'p1' });

    fixture.componentInstance.removePhoto(photo('p1'));
    const req = httpMock.expectOne('/api/admin/photos/p1');
    expect(req.request.method).toBe('DELETE');
    req.flush(null, { status: 204, statusText: 'No Content' });

    expect(fixture.componentInstance.photos().length).toBe(0);
    expect(fixture.componentInstance.gallery()?.coverPhotoId).toBeNull();
    confirmSpy.mockRestore();
  });
});
