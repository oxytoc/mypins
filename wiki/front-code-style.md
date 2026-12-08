# Frontend code-style

Angular 21 — строгие правила для Worker/Reviewer. Контракты API — в `architecture-and-contracts.md`.

## Стек

Angular 21 (standalone, SSR `@angular/ssr`), Taiga UI 5.15, RxJS 7.8, TypeScript 5.9 strict,
SCSS, Vitest (`@angular/build:unit-test`).

Zoneless: `provideZonelessChangeDetection()` в `app.config.ts` (старое имя —
`provideExperimentalZonelessChangeDetection()`). Сейчас не подключён: при правке конфига
включить; новый код не должен зависеть от Zone.js.

## Строгие запреты

- Zone.js и `NgZone` — запрещены.
- `@Input()` / `@Output()` — только `input()`, `input.required()`, `output()`, `model()`.
- `*ngIf` / `*ngFor` / `*ngSwitch` — только control flow `@if`, `@for`, `@switch`, `@empty`.
- Change detection по умолчанию запрещена: `changeDetection: ChangeDetectionStrategy.OnPush`.
- Конструкторная инъекция — только `inject()`.
- `any` — запрещён (tsconfig `strict` + `strictTemplates`).
- NgModules — запрещены; standalone + ленивый `loadComponent` в роутах.

## Каркас компонента

```ts
@Component({
  selector: 'app-xyz',
  standalone: true,
  imports: [RouterLink, TaigaUiModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './xyz.component.html',
  styleUrl: './xyz.component.scss',
})
export class Xyz {
  readonly #service = inject(XyzService); // приватное поле через inject()
  readonly item = input.required<Item>(); // вход
  readonly save = output<Item>(); // выход
  readonly title = model(''); // two-way
  readonly loading = signal(true); // состояние
  readonly visible = computed(() => !this.loading());
}
```

## Состояние и HTTP

- Локальное состояние — `signal`/`computed`; мутация обычных полей запрещена.
- Общее состояние — сервис-сигналы по образцу `entities/*/…service.ts`:
  `readonly #user = signal<User | null>(null)`, наружу `.asReadonly()`.
- RxJS в компонентах — через `toSignal(..., { initialValue })`, `rxResource`/`httpResource`;
  ручные подписки — только с `takeUntilDestroyed()`.
- Сервисы тонкие: `inject(HttpClient)` + типизированные модели из `entities/*.model.ts`;
  UI-логика в сервисах запрещена.

```ts
readonly photos = toSignal(this.#service.list(), { initialValue: [] });
readonly feed = httpResource<PhotoFeedResponse>(() => `/api/galleries/public?cursor=${this.cursor() ?? ''}`);
```

## Шаблоны и i18n

- `@for` всегда с `track`; bindings — через signals (`[src]="photo.thumbUrl"`).
- Все пользовательские строки — i18n-маркер `i18n="@@key"`; после правок `npm run extract-i18n`;
  локали: `src/locale/messages.xlf` (en — source) и `messages.ru.xlf` (ru).
- Taiga UI — импорт из `@taiga-ui/*`; общий набор — `shared/taiga.module.ts`.

## SSR-ограничения

- Browser-only API (`window`, `IntersectionObserver`) — только в `afterNextRender()`
  или под `typeof`-проверкой; моки — `@ng-web-apis/universal`.
- Не полагаться на Zone для ре-рендера; Title/Meta — сервисы `Title`/`Meta`;
  приватные галереи — `<meta name="robots" content="noindex, nofollow">`.

## Форматирование

Prettier (`.prettierrc`): printWidth 100, singleQuote, `*.html` — parser angular. ESLint нет.
Перед коммитом — `npx prettier --write`; полный список команд — в `commands-and-ci.md`.