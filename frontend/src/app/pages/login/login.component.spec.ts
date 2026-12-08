import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { provideTaiga } from '@taiga-ui/core';

import { Login } from './login.component';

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

describe('Login', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [Login],
      providers: [
        provideRouter([
          { path: '', component: Blank },
          { path: 'admin/galleries', component: Blank },
        ]),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideTaiga(),
      ],
    }).compileComponents();
  });

  function create() {
    const fixture = TestBed.createComponent(Login);
    fixture.detectChanges();
    return fixture;
  }

  it('email and password are required', () => {
    const fixture = create();
    const form = fixture.componentInstance['form'];

    expect(form.invalid).toBe(true);
    expect(form.controls.email.hasError('required')).toBe(true);
    expect(form.controls.password.hasError('required')).toBe(true);

    form.controls.email.setValue('admin@example.com');
    form.controls.password.setValue('secret');
    expect(form.valid).toBe(true);
  });

  it('email must have a valid format', () => {
    const fixture = create();
    const form = fixture.componentInstance['form'];

    form.controls.email.setValue('not-an-email');
    expect(form.controls.email.hasError('email')).toBe(true);

    form.controls.email.setValue('admin@example.com');
    expect(form.controls.email.hasError('email')).toBe(false);
  });

  it('submits the form on ngSubmit (Enter), not only on button click', () => {
    const fixture = create();
    const httpMock = TestBed.inject(HttpTestingController);
    const form = fixture.componentInstance['form'];

    form.setValue({ email: 'admin@example.com', password: 'secret' });
    fixture.detectChanges();

    const formEl = fixture.nativeElement.querySelector('form') as HTMLFormElement;
    formEl.dispatchEvent(new Event('submit'));

    const req = httpMock.expectOne('/api/auth/login');
    expect(req.request.body).toEqual({ email: 'admin@example.com', password: 'secret' });
    req.flush({ user: { id: 'u1', email: 'admin@example.com' } });
  });

  it('does not submit an invalid form', () => {
    const fixture = create();
    const httpMock = TestBed.inject(HttpTestingController);

    const formEl = fixture.nativeElement.querySelector('form') as HTMLFormElement;
    formEl.dispatchEvent(new Event('submit'));

    httpMock.expectNone('/api/auth/login');
  });

  /** Логин с заданным returnUrl; возвращает url после навигации. */
  async function loginWith(returnUrl?: string): Promise<string> {
    TestBed.overrideProvider(ActivatedRoute, {
      useValue: {
        snapshot: { queryParamMap: convertToParamMap(returnUrl ? { returnUrl } : {}) },
      },
    });
    const fixture = TestBed.createComponent(Login);
    fixture.detectChanges();
    const httpMock = TestBed.inject(HttpTestingController);

    fixture.componentInstance['form'].setValue({ email: 'a@b.c', password: 'secret' });
    fixture.componentInstance.login();
    httpMock.expectOne('/api/auth/login').flush({ user: { id: 'u1', email: 'a@b.c' } });
    await fixture.whenStable();
    return TestBed.inject(Router).url;
  }

  it('navigates to a relative returnUrl after login', async () => {
    expect(await loginWith('/admin/galleries')).toBe('/admin/galleries');
  });

  it('rejects a protocol-relative returnUrl (open-redirect guard)', async () => {
    expect(await loginWith('//evil.com')).toBe('/');
  });

  it('falls back to / without a returnUrl', async () => {
    expect(await loginWith()).toBe('/');
  });
});
