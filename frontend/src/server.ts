import {
  AngularNodeAppEngine,
  createNodeRequestHandler,
  isMainModule,
  writeResponseToNodeResponse,
} from '@angular/ssr/node';
import express from 'express';
import { join } from 'node:path';
import { createProxyMiddleware } from 'http-proxy-middleware';

const browserDistFolder = join(import.meta.dirname, '../browser');

const app = express();
const angularApp = new AngularNodeAppEngine();

const API_TARGET = process.env['API_URL'] || 'http://localhost:8080';

// 1. Прокси для API
// pathRewrite выглядит как дублирование префикса, но это рабочий механизм:
// express монтирует мидлвар на '/api' и СРЕЗАЕТ его из req.url, поэтому в
// pathRewrite приходит '/galleries/...'; rewrite возвращает '/api/...' —
// иначе Ktor получил бы путь без префикса и отдал бы 404. Не «чинить».
app.use('/api', createProxyMiddleware({
    target: API_TARGET,
    changeOrigin: true,
    pathRewrite: { '^/': '/api/' },
}));

// 2. Раздача статики для мультиязычной структуры папок
// Angular соберет файлы в dist/browser/ru, dist/browser/en и т.д.
// Этот мидлвар корректно отдаст файлы (js, css, картинки) для каждого языка.
app.use(
  express.static(browserDistFolder, {
    maxAge: '1y',
    index: false,
    redirect: false,
  }),
);

// 3. Автоматический редирект с корня сайта на язык пользователя
app.get('/', (req, res, next) => {
  // Проверяем, запущено ли приложение через `ng serve`
  const isDevMode = process.env['NODE_ENV'] === 'development';

  if (isDevMode) {
    // В режиме разработки ПРОПУСКАЕМ редирект и сразу идем к рендерингу Angular на корневом пути
    return next();
  }

  const supportedLanguages = ['ru', 'en']; 
  const acceptLang = req.headers['accept-language'] || '';
  
  const detectedLang = supportedLanguages.find(lang => acceptLang.includes(lang)) || 'en';
  
  res.redirect(302, `/${detectedLang}/`);
});

// 4. Рендеринг Angular приложения (Остается без изменений)
// AngularNodeAppEngine сам поймет, какую локаль рендерить, глядя на префикс /ru/ или /en/ в req.url
app.use((req, res, next) => {
  angularApp
    .handle(req)
    .then((response) =>
      response ? writeResponseToNodeResponse(response, res) : next(),
    )
    .catch(next);
});

if (isMainModule(import.meta.url) || process.env['pm_id']) {
  const port = process.env['PORT'] || 4000;
  app.listen(port, (error) => {
    if (error) {
      throw error;
    }
    console.log(`Node Express server listening on http://localhost:${port}`);
  });
}

export const reqHandler = createNodeRequestHandler(app);
