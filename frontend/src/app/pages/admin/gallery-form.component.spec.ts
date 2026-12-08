import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { provideTaiga } from '@taiga-ui/core';
import { of, Subject } from 'rxjs';

import { Gallery } from '../../entities/gallery/gallery.model';
import { PhotoService, UploadProgress } from '../../entities/photo/photo.service';
import { GalleryForm } from './gallery-form.component';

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

@Component({ selector: 'app-blank', template: '' })
class Blank {}

const existingGallery: Gallery = {
  id: 'g1',
  slug: 'secret',
  title: 'Title',
  description: null,
  isPrivate: true,
  hasPinCode: true,
  hasAccess: true,
  coverPhotoId: null,
  createdAt: '2026-01-01T00:00:00Z',
};

describe('GalleryForm', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [GalleryForm],
      providers: [
        provideRouter([
          { path: 'admin/galleries', component: Blank },
          { path: 'admin/galleries/:id', component: Blank },
        ]),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideTaiga(),
      ],
    }).compileComponents();
  });

  /** create-режим без id; edit-режим — с id и ответом GET на загрузку галереи. */
  function createForm(editId?: string) {
    if (editId) {
      TestBed.overrideProvider(ActivatedRoute, {
        useValue: { snapshot: { paramMap: convertToParamMap({ id: editId }) } },
      });
    }
    const fixture = TestBed.createComponent(GalleryForm);
    fixture.detectChanges();
    const httpMock = TestBed.inject(HttpTestingController);
    if (editId) {
      httpMock.expectOne(`/api/admin/galleries/${editId}`).flush(existingGallery);
      fixture.detectChanges();
    }
    return { fixture, httpMock, form: fixture.componentInstance['form'] };
  }

  it('title is required and must not be blank', () => {
    const { form } = createForm();

    expect(form.controls.title.hasError('required')).toBe(true);
    form.controls.title.setValue('   ');
    expect(form.controls.title.valid).toBe(false);
    form.controls.title.setValue('Hello');
    expect(form.controls.title.valid).toBe(true);
  });

  it('create: PIN is required for a private gallery', () => {
    const { form } = createForm();

    form.controls.isPrivate.setValue(true);
    expect(form.controls.pinCode.hasError('required')).toBe(true);
    expect(form.invalid).toBe(true);

    form.controls.pinCode.setValue('1234');
    expect(form.controls.pinCode.valid).toBe(true);
  });

  it('create: PIN must be exactly 4 digits', () => {
    const { form } = createForm();
    form.controls.isPrivate.setValue(true);

    for (const bad of ['123', '12345', 'abcd', '12a4']) {
      form.controls.pinCode.setValue(bad);
      expect(form.controls.pinCode.hasError('pattern')).toBe(true);
    }

    form.controls.pinCode.setValue('0000');
    expect(form.controls.pinCode.valid).toBe(true);
  });

  it('create: public gallery does not require a PIN', () => {
    const { form } = createForm();

    expect(form.controls.isPrivate.value).toBe(false);
    expect(form.controls.pinCode.valid).toBe(true);
  });

  it('create: toggling private off removes the PIN requirement', () => {
    const { form } = createForm();

    form.controls.isPrivate.setValue(true);
    expect(form.controls.pinCode.hasError('required')).toBe(true);

    form.controls.isPrivate.setValue(false);
    expect(form.controls.pinCode.hasError('required')).toBe(false);
    expect(form.controls.pinCode.valid).toBe(true);
  });

  it('edit: loads the gallery into the form and empty PIN is valid (keep current)', () => {
    const { form } = createForm('g1');

    expect(form.controls.title.value).toBe('Title');
    expect(form.controls.description.value).toBe('');
    expect(form.controls.isPrivate.value).toBe(true);
    expect(form.controls.pinCode.value).toBe('');
    expect(form.controls.pinCode.valid).toBe(true);
    expect(form.valid).toBe(true);
  });

  it('edit: non-empty PIN must still be 4 digits', () => {
    const { form } = createForm('g1');

    form.controls.pinCode.setValue('12');
    expect(form.controls.pinCode.hasError('pattern')).toBe(true);

    form.controls.pinCode.setValue('4321');
    expect(form.controls.pinCode.valid).toBe(true);
  });

  it('save() in edit mode sends trimmed values and omits an empty PIN', () => {
    const { fixture, httpMock, form } = createForm('g1');

    form.patchValue({ title: '  Edited  ', description: '   ', isPrivate: true, pinCode: '' });
    fixture.componentInstance.save();

    const req = httpMock.expectOne('/api/admin/galleries/g1');
    expect(req.request.method).toBe('PUT');
    expect(req.request.body).toEqual({ title: 'Edited', isPrivate: true });
    req.flush(existingGallery);
  });

  it('save() does not create a private gallery without a PIN', () => {
    const { fixture, httpMock, form } = createForm();

    form.patchValue({ title: 'New', isPrivate: true, pinCode: '' });
    fixture.componentInstance.save();

    httpMock.expectNone('/api/admin/galleries');
    expect(fixture.componentInstance.saving()).toBe(false);
  });

  it('save() creates the gallery with the PIN and marks it created', () => {
    const { fixture, httpMock, form } = createForm();

    form.patchValue({
      title: ' New ',
      description: ' desc ',
      isPrivate: true,
      pinCode: '1234',
    });
    fixture.componentInstance.save();

    const req = httpMock.expectOne('/api/admin/galleries');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({
      title: 'New',
      description: 'desc',
      isPrivate: true,
      pinCode: '1234',
    });
    req.flush({ ...existingGallery, id: 'g2' });

    expect(fixture.componentInstance.created()).toBe(true);
    expect(fixture.componentInstance.createdGalleryId()).toBe('g2');
  });

  it('files control enqueues only allowed files and resets itself', () => {
    const { fixture, form } = createForm();

    const ok = new File(['x'], 'ok.jpg', { type: 'image/jpeg' });
    const wrongType = new File(['x'], 'doc.txt', { type: 'text/plain' });
    const tooBig = new File(['x'], 'big.png', { type: 'image/png' });
    Object.defineProperty(tooBig, 'size', { value: 11 * 1000 * 1000 });

    form.controls.files.setValue([ok, wrongType, tooBig]);

    const uploads = fixture.componentInstance.uploads();
    expect(uploads.length).toBe(1);
    expect(uploads[0].file).toBe(ok);
    expect(form.controls.files.value).toEqual([]);
  });

  it('edit mode ignores file selection', () => {
    const { fixture, form } = createForm('g1');

    form.controls.files.setValue([new File(['x'], 'ok.jpg', { type: 'image/jpeg' })]);
    expect(fixture.componentInstance.uploads().length).toBe(0);
  });

  it('create: toggling private off clears a partial PIN and keeps the form valid', () => {
    const { form } = createForm();

    form.controls.title.setValue('Public');
    form.controls.isPrivate.setValue(true);
    form.controls.pinCode.setValue('12');
    expect(form.invalid).toBe(true);

    form.controls.isPrivate.setValue(false);
    expect(form.controls.pinCode.value).toBe('');
    expect(form.valid).toBe(true);
  });

  it('save() for a public gallery does not send pinCode', () => {
    const { fixture, httpMock, form } = createForm();

    form.patchValue({ title: 'Public', isPrivate: false, pinCode: '1234' });
    fixture.componentInstance.save();

    const req = httpMock.expectOne('/api/admin/galleries');
    expect(req.request.body).toEqual({ title: 'Public', isPrivate: false });
    req.flush({ ...existingGallery, id: 'g2' });
  });

  it('create: one file with multiple progress events commits exactly once', () => {
    const { fixture, httpMock, form } = createForm();
    const photoService = TestBed.inject(PhotoService);
    const file = new File(['a'], 'a.jpg', { type: 'image/jpeg' });
    const progress$ = new Subject<UploadProgress>();
    const uploadSpy = vi
      .spyOn(photoService, 'uploadToPresigned')
      .mockReturnValue(progress$.asObservable());

    form.patchValue({ title: 'New' });
    form.controls.files.setValue([file]);
    fixture.componentInstance.save();
    httpMock.expectOne('/api/admin/galleries').flush({ ...existingGallery, id: 'g2' });
    httpMock
      .expectOne('/api/admin/photos/presign')
      .flush({ uploadUrl: 'http://minio/a', key: 'k1' });

    // Прогресс-бар обновляется на каждом событии; commit до done не уходит.
    progress$.next({ file, loaded: 1, total: 4, done: false });
    expect(fixture.componentInstance.uploads()[0].progress()).toBe(25);
    httpMock.expectNone('/api/admin/photos/commit');
    progress$.next({ file, loaded: 2, total: 4, done: false });
    expect(fixture.componentInstance.uploads()[0].progress()).toBe(50);
    httpMock.expectNone('/api/admin/photos/commit');

    progress$.next({ file, loaded: 4, total: 4, done: true });
    progress$.complete();
    const commit = httpMock.expectOne('/api/admin/photos/commit');
    expect(commit.request.body).toEqual({ galleryId: 'g2', key: 'k1' });
    commit.flush({
      id: 'p1',
      galleryId: 'g2',
      gallerySlug: 'secret',
      originalUrl: 'o',
      thumbUrl: 't',
      width: null,
      height: null,
      createdAt: '2026-01-01T00:00:00Z',
    });

    // Ровно один commit-запрос, один элемент очереди в состоянии done.
    expect(httpMock.match('/api/admin/photos/commit').length).toBe(0);
    httpMock.verify();
    const uploads = fixture.componentInstance.uploads();
    expect(uploads.length).toBe(1);
    expect(uploads[0].state()).toBe('done');
    expect(uploads[0].progress()).toBe(100);
    expect(fixture.componentInstance.failedUploads()).toBe(0);

    uploadSpy.mockRestore();
  });

  it('create: sequential uploads, partial failure keeps the form with a warning', () => {
    const { fixture, httpMock, form } = createForm();
    const photoService = TestBed.inject(PhotoService);
    // PUT на presigned URL — реальный XHR; в тесте подменяем контролируемым observable.
    // Несколько событий прогресса + финальное done — commit должен уйти ровно один раз.
    const uploadSpy = vi
      .spyOn(photoService, 'uploadToPresigned')
      .mockImplementation((_url, file) =>
        of({ file, loaded: 1, total: 2, done: false }, { file, loaded: 2, total: 2, done: true }),
      );

    const fileA = new File(['a'], 'a.jpg', { type: 'image/jpeg' });
    const fileB = new File(['b'], 'b.png', { type: 'image/png' });
    form.patchValue({ title: 'New' });
    form.controls.files.setValue([fileA, fileB]);

    fixture.componentInstance.save();
    httpMock.expectOne('/api/admin/galleries').flush({ ...existingGallery, id: 'g2' });

    // Файл 1: presign → upload → commit падает.
    httpMock
      .expectOne('/api/admin/photos/presign')
      .flush({ uploadUrl: 'http://minio/a', key: 'k1' });
    const commit1 = httpMock.expectOne('/api/admin/photos/commit');
    expect(commit1.request.body).toEqual({ galleryId: 'g2', key: 'k1' });
    commit1.flush('boom', { status: 500, statusText: 'Server Error' });

    // Файл 2 стартует только после завершения первого — последовательная очередь.
    httpMock
      .expectOne('/api/admin/photos/presign')
      .flush({ uploadUrl: 'http://minio/b', key: 'k2' });
    httpMock.expectOne('/api/admin/photos/commit').flush({
      id: 'p1',
      galleryId: 'g2',
      gallerySlug: 'secret',
      originalUrl: 'o',
      thumbUrl: 't',
      width: null,
      height: null,
      createdAt: '2026-01-01T00:00:00Z',
    });
    expect(httpMock.match(() => true).length).toBe(0);

    const uploads = fixture.componentInstance.uploads();
    expect(uploads[0].state()).toBe('error');
    expect(uploads[1].state()).toBe('done');
    expect(fixture.componentInstance.failedUploads()).toBe(1);
    expect(fixture.componentInstance.saving()).toBe(false);
    // Частичный сбой — остаёмся на форме, без навигации.
    expect(TestBed.inject(Router).url).toBe('/');

    fixture.detectChanges();
    const warning = fixture.nativeElement.querySelector(
      'div[tuiNotification][appearance="warning"]',
    );
    expect(warning?.textContent).toContain('Some photos failed to upload');

    // Удаление error-элемента декрементит failedUploads.
    fixture.componentInstance.removeUpload(uploads[0]);
    expect(fixture.componentInstance.failedUploads()).toBe(0);
    expect(fixture.componentInstance.uploads().length).toBe(1);

    uploadSpy.mockRestore();
  });
});
