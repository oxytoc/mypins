import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';

import { AuthService } from '../../entities/auth/auth.service';
import { TaigaUiModule } from '../../shared/taiga.module';

@Component({
  selector: 'app-login',
  imports: [ReactiveFormsModule, TaigaUiModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './login.component.html',
  styleUrl: './login.component.scss',
})
export class Login {
  readonly #auth = inject(AuthService);
  readonly #router = inject(Router);
  readonly #route = inject(ActivatedRoute);
  readonly #destroyRef = inject(DestroyRef);

  protected readonly form = new FormGroup({
    email: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.email],
    }),
    password: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
  });

  readonly error = signal('');
  readonly pending = signal(false);

  login(): void {
    if (this.form.invalid || this.pending()) return;
    this.error.set('');
    this.pending.set(true);

    const { email, password } = this.form.getRawValue();
    this.#auth
      .login(email, password)
      .pipe(takeUntilDestroyed(this.#destroyRef))
      .subscribe({
        next: (res) => {
          this.#auth.setUser(res.user);
          this.#router.navigate([this.#safeReturnUrl()]);
        },
        error: (err: HttpErrorResponse) => {
          const body: unknown = err.error;
          const message =
            typeof body === 'object' &&
            body !== null &&
            'error' in body &&
            typeof body.error === 'string' &&
            body.error
              ? body.error
              : $localize`:@@loginFailedFallback:Login failed`;
          this.error.set(message);
          this.pending.set(false);
        },
        complete: () => this.pending.set(false),
      });
  }

  /** returnUrl из query-параметров; только относительный путь (защита от open-redirect). */
  #safeReturnUrl(): string {
    const returnUrl = this.#route.snapshot.queryParamMap.get('returnUrl');
    return returnUrl && returnUrl.startsWith('/') && !returnUrl.startsWith('//') ? returnUrl : '/';
  }
}
