import { Component, inject, OnDestroy, signal } from '@angular/core';
import { Router, RouterLink, RouterOutlet } from '@angular/router';
import { Subscription } from 'rxjs';
import { TuiAppBar } from '@taiga-ui/layout';
import { TuiIcon } from '@taiga-ui/core';

import { AuthService } from '../../entities/auth/auth.service';
import { TaigaUiModule } from '../../shared/taiga.module';

@Component({
  selector: 'app-main-layout',
  standalone: true,
  imports: [RouterOutlet, RouterLink, ...TuiAppBar, TuiIcon, TaigaUiModule],
  templateUrl: './main.component.html',
  styleUrl: './main.component.scss',
})
export class MainLayout implements OnDestroy {
  readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly _subscription = new Subscription();

  readonly menuOpen = signal(false);
  readonly loggingOut = signal(false);

  logout() {
    this.menuOpen.set(false);
    this.loggingOut.set(true);
    this._subscription.add(
      this.auth.logout().subscribe({
        next: () => {
          this.auth.setUser(null);
          this.router.navigate(['/']);
        },
        complete: () => this.loggingOut.set(false),
      }),
    );
  }

  ngOnDestroy(): void {
    this._subscription.unsubscribe();
  }
}
