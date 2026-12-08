import { HttpClient } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { Observable, catchError, map, of, shareReplay } from 'rxjs';

import { User } from '../user/user.model';

@Injectable({ providedIn: 'root' })
export class AuthService {
  readonly #http = inject(HttpClient);
  readonly #user = signal<User | null>(null);
  readonly #loaded = signal(false);
  /** Кеш запроса статуса: гвард может вызываться многократно — GET выполняется один раз. */
  #ready$: Observable<User | null> | null = null;

  readonly user = this.#user.asReadonly();
  readonly loaded = this.#loaded.asReadonly();
  readonly isAuthenticated = () => this.#user() !== null;

  /** Единая точка входа для гвардов: эммитит статус сессии, ошибки → null. */
  ready(): Observable<User | null> {
    this.#ready$ ??= this.#http.get<{ user: User }>('/api/auth/me').pipe(
      map((res) => {
        this.#user.set(res.user);
        this.#loaded.set(true);
        return res.user;
      }),
      catchError(() => {
        this.#user.set(null);
        this.#loaded.set(true);
        return of(null);
      }),
      shareReplay({ bufferSize: 1, refCount: false }),
    );
    return this.#ready$;
  }

  init() {
    this.ready().subscribe();
  }

  login(email: string, password: string) {
    return this.#http.post<{ user: User }>('/api/auth/login', { email, password });
  }

  logout() {
    return this.#http.post<{ message: string }>('/api/auth/logout', {});
  }

  setUser(user: User | null) {
    this.#user.set(user);
  }
}
