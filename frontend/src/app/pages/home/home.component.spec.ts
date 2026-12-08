import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideTaiga } from '@taiga-ui/core';

import { GalleryCardsResponse } from '../../entities/gallery/gallery.model';
import { Home } from './home.component';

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

const cards: GalleryCardsResponse = {
  items: [
    {
      id: 'g1',
      slug: 'weddings',
      title: 'Weddings',
      description: 'Best day ever',
      cover: { url: '/api/media/thumbs/t1.jpg', width: 300, height: 200 },
      createdAt: '2026-01-01T00:00:00Z',
    },
    {
      id: 'g2',
      slug: 'no-photos',
      title: 'Empty gallery',
      description: null,
      cover: null,
      createdAt: '2026-01-02T00:00:00Z',
    },
  ],
  nextCursor: null,
};

describe('Home (gallery cards)', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [Home],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideTaiga(),
      ],
    }).compileComponents();
  });

  function create(response: GalleryCardsResponse = cards) {
    const fixture = TestBed.createComponent(Home);
    const httpMock = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    const req = httpMock.expectOne('/api/galleries/cards');
    expect(req.request.method).toBe('GET');
    req.flush(response);
    fixture.detectChanges();
    return { fixture, httpMock };
  }

  it('renders gallery cards linked to /gallery/{slug}', () => {
    const { fixture } = create();

    const links = fixture.nativeElement.querySelectorAll('a.gallery-card');
    expect(links.length).toBe(2);
    expect(links[0].getAttribute('href')).toBe('/gallery/weddings');
    expect(links[1].getAttribute('href')).toBe('/gallery/no-photos');
    expect(links[0].textContent).toContain('Weddings');
    expect(links[0].textContent).toContain('Best day ever');
  });

  it('renders the cover image with dimensions and lazy loading', () => {
    const { fixture } = create();

    const img = fixture.nativeElement.querySelector('a.gallery-card img');
    expect(img.getAttribute('src')).toBe('/api/media/thumbs/t1.jpg');
    expect(img.getAttribute('width')).toBe('300');
    expect(img.getAttribute('height')).toBe('200');
    expect(img.getAttribute('loading')).toBe('lazy');
    expect(img.getAttribute('alt')).toBe('Weddings');
  });

  it('renders a placeholder instead of an image when cover is null', () => {
    const { fixture } = create();

    const links = fixture.nativeElement.querySelectorAll('a.gallery-card');
    expect(links[1].querySelector('img')).toBeNull();
    expect(links[1].querySelector('.gallery-cover--placeholder')).not.toBeNull();
  });

  it('shows the empty state when there are no galleries', () => {
    const { fixture } = create({ items: [], nextCursor: null });

    expect(fixture.nativeElement.querySelectorAll('a.gallery-card').length).toBe(0);
    expect(fixture.nativeElement.textContent).toContain('No galleries published yet');
  });

  it('shows the error notification when the request fails', () => {
    const fixture = TestBed.createComponent(Home);
    const httpMock = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    httpMock
      .expectOne('/api/galleries/cards')
      .flush({ error: 'boom' }, { status: 500, statusText: 'Server Error' });
    fixture.detectChanges();

    expect(fixture.componentInstance.error()).toBe(true);
    expect(fixture.nativeElement.textContent).toContain('Failed to load galleries');
  });
});
