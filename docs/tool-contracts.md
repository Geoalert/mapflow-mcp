# MCP: API-контракты и целевой набор инструментов

Первичная проверка: 2026-10-14. Контракты ниже фиксируют первоначальный аудит; дополнения от 2026-10-27 перечислены отдельно. Статус живой проверки каждого инструмента фиксируется отдельно от локальных тестов.

## Единая политика вывода геометрии

Актуальное дополнение к контрактам ниже: `get-geoboundary`, `buffer-aoi`, `get-mosaic`, `search-imagery-catalog`, `get-image-metadata` используют `geometryMode=summary|simplified|full`, включая все `previews`.

- По умолчанию только ID точной геометрии, bbox/площадь, число вершин, размер полного GeoJSON. Каталог: `footprintSummary`, превью: `geometrySummary`, мозаики: `geometrySummary`; координаты опциональны.
- `simplified`: только для отображения, до 200 вершин по умолчанию (`maxVertices` 4–1000). Неподходящие или небезопасные для упрощения полигоны возвращаются сводкой. Отверстия не упрощаются, если исходник не помещается в бюджет вершин.
- `full`: явный `maxOutputBytes` (1024–262144) и предупреждение о контексте. Без бюджета координаты не выдаются. `includeGeometry=true` — совместимый псевдоним full, без обхода лимита; нельзя сочетать с geometryMode.
- Лимит применяется ко всему MCP-ответу, включая text и structuredContent. Summary/simplified: максимум 32 KiB. При превышении удаляются все координаты и возвращается `requiredOutputBytes`; если не помещается даже сводка, ошибка `GEOMETRY_OUTPUT_TOO_LARGE` с предложением уменьшить страницу.
- Параметры представления не передаются в backend. По geometryId расчёт и запуск используют только точный исходник.

## Дополнения 2026-11-10: кеш геометрий

- `get-geoboundary` и `buffer-aoi` возвращают `geometryId`, `expiresAt`, bbox и площадь; координаты подчиняются единой политике выше.
- `buffer-aoi`, `search-imagery-catalog`, `calculate-cost`, `start-processing` принимают ровно одно из `geometry` / `geometryId`; для стоимости альтернативой остаётся `areaSqKm`. После разрешения ID работают прежние проверки API-контрактов.
- Кеш в памяти общего HTTP handler / stdio-сервера: 24 часа неактивности, 1000 записей, 32 MiB сериализованных координат, LRU-вытеснение. Очистка истёкших записей происходит при обращениях к кешу. `expiresAt` — срок на момент создания; чтение продлевает TTL.
- Владелец: хеш проверенных issuer/subject для OAuth, хеш API-токена для legacy/stdio. Обновление OAuth-токена не теряет доступ; смена API-токена создаёт другую область доступа.
- Буфер создаёт новый ID без изменения исходника. Рестарт, вытеснение, истечение TTL и чужой ID дают `GEOMETRY_EXPIRED`: повторить получение/буферизацию, затем расчёт и подтверждение стоимости. Слишком большая запись даёт `GEOMETRY_TOO_LARGE`.
- Реплики не разделяют кеш: требуется одна реплика или маршрутизация пользователя к одному процессу. Кеш не сохраняется в backend. Прямой GeoJSON остаётся совместимым входом; компактные ответы заменяют прежние полные ответы геокодинга/буферизации по умолчанию.

## Дополнения 2026-11-09

- Актуальный MCP main/duty: `452c27d`; исправления чеклиста #103 подготовлены отдельно, не выложены. Подробности и ограничения проверки: [checklist-103-audit.md](checklist-103-audit.md).
- My Imagery передаёт `mosaicId` и в расчёт, и в запуск. Старый адаптер с пустым объектом был ошибочным.
- Каталог сохраняет `footprint` и составные `previews`; Skywatch исключён. Ошибки неприменимых фильтров невыбранных провайдеров отфильтрованы, реальные ошибки сохранены. Для выбора лучшего снимка нужно учитывать сортировку и пагинацию.
- Добавлен 19-й инструмент `get-processing-result`, описан ниже. Из ответа processing убраны внутренние layer URL, не являющиеся ссылками скачивания.
- В duty backend `a5b00a4d` уже есть `ResultService.canReadResult`: actor проверяется через `processingExistsToSee`, AOI — через `aoiOfProcessing`. Ниже замечание первоначального аудита относится к старому backend.

## Дополнения 2026-10-27

- Добавлен 18-й инструмент `create-project`: `name` (непустое после trim, максимум 128 символов), `description?` (максимум 1024), `POST /rest/projects` → существующий `ProjectJson`. ID ответа используется в `start-processing.projectId`. Проверены `ProjectResource`, `CreateProjectInputJson` и лимиты в `ProjectService` на duty-коммите WM `b129ffec`. Произвольные `displayProperties`, права и sharing не открываются. Аннотации: запись, не разрушительная, не идемпотентная. При неопределённом исходе создания сначала проверить `list-projects`, без автоматического повтора POST. Исторический список v1 ниже содержит прежние 17 инструментов.
- По WM `origin/master` `190a2fcb`: nullable стоимость и параметры обработки, nullable dataProvider/zoom в SourceParams и feedback рейтинга сохраняются в MCP. Это относится также к ответу запуска и кратким элементам страницы.
- Статистика допускает `geometryType: null` для пустой группы и сохраняет `displayName`, `color`, `metric`, `order`.
- `get-image-metadata` принимает `imageId`, необязательные `dataProvider` и `zoom`. Общий поиск использует `GET /rest/catalog/{imageId}?provider_name=...`; ArcGIS/CG отображаются в `cgmosaic`, варианты Orbview — в `orbview`. Неоднозначный результат требует выбора провайдера/zoom. Старый `/rest/catalog/meta/{imageId}` работает только с явным `dataProvider=maxar`: backend fetchMeta пока поддерживает только Maxar.
- `list-processings` поддерживает сортировку `UPDATED`.
- Геопоиск имеет тайм-аут и общую очередь Nominatim для HTTP-запросов в одном handler.

### Живая проверка duty, 2026-10-27 14:54 UTC

Runtime: `cfaae78bac519bb9fe379bacd159ae890a41d717`, образ `cfaae78`,
digest `sha256:2b194670f4eba3670ccd8438de15bdfd13ce552e801f70313e25c941719bd716`.
[Сборка 48850](https://git.idono.work/geoalert-projects/map-flow/mapflow-mcp-docker/-/pipelines/48850)
успешна. [Deployment MR !29](https://git.idono.work/geoalert-projects/map-flow/mapflow-platform-kubernetes/-/merge_requests/29)
слит; Helm lint, dryrun и
[duty deploy 149054](https://git.idono.work/geoalert-projects/map-flow/mapflow-platform-kubernetes/-/jobs/149054)
успешны. Вызовы выполнялись через OAuth-подключение к `/mcp/oauth`.
Локальные проверки: `bun validate` и 104 теста прошли.

| Инструменты | Живой результат |
|---|---|
| `get-limits`, `list-models`, `list-imagery-sources` | Успешные ответы аккаунта |
| `list-projects`, `get-project` | Страница проектов; default разрешается в UUID |
| `list-mosaics` | Успешная пустая страница, total=0 |
| `list-processings`, `get-processing` | Читаются provider- и catalog-задачи, включая `dataProvider: null` |
| `get-processing-statistics` | READY с группами/классами и nullable presentation fields; также COMPUTING |
| `search-imagery-catalog` | ArcGIS, ID `1053325`, варианты zoom 17/18; backend также возвращает предупреждения о невыбранных провайдерах |
| `get-geoboundary`, `buffer-aoi` | Геометрия и площадь с явным буфером 50 м |
| `calculate-cost`, `start-processing` | Оценка и запуск с provider/catalog источниками; новый catalog-запуск после deploy возвращает валидный ответ |
| `get-image-metadata` | ArcGIS lookup не работает: после обновления схемы вызов с `imageId=1053325`, `dataProvider=arcgis_world_imagery`, `zoom=18` по-прежнему возвращает NOT_FOUND. Причина подтверждена в upstream-провайдере, см. ниже |
| `get-mosaic`, `get-mosaic-status` | Живые вызовы пропущены по согласованию: нет тестовой мозаики. Покрыты fixtures и MCP-тестами |

Таким образом, успешно вызваны 14 из 17 инструментов; это **не** подтверждение
полной работоспособности всех инструментов.

Платные тесты разрешены пользователем. Общая AOI — около 9457 м² в Ереване:

| ID обработки | Конфигурация | Кредиты | Последний результат |
|---|---|---:|---|
| `58c3fefc-28b0-4042-a8ec-3a4260cd70c2` | Buildings, Mapbox zoom 18 | 23 | OK; статистика READY, 12 объектов |
| `4b2423a4-c4e0-42ef-a600-60a16a990847` | Roads, ArcGIS catalog zoom 18 | 8 | OK; статистика READY, 1 объект |
| `c765a3ae-ab02-446b-ab54-93283da93aad` | Buildings, ArcGIS catalog zoom 18, Heights=false | 13 | OK; статистика READY, 8 объектов, 3019.77 м² (проверено 2026-10-27 19:12 Asia/Yerevan) |

До deploy ответ запуска Roads не прошёл старую схему; задача восстановлена через
`list-processings`, повторный платный POST не выполнялся. Списание за три запуска:
44 кредита, совпадает с разницей баланса 9216 → 9172.

### Причина ArcGIS NOT_FOUND, дополнительная проверка 2026-10-27

Схема подключения обновлена; новые аргументы доходят до MCP. Это не устранило
NOT_FOUND. Read-only диагностика развёрнутого `cg-mosaic-search:5e85613a`
подтвердила HTTP 200 с телом `[]` непосредственно от
`GET /api/v0/meta/1053325`, до WM и MCP.

- `router/meta.py:get_image_meta` вызывает `MetaService.get_image_meta`.
- `service/meta_service.py` вызывает `get_image_meta` у каждого включённого провайдера.
- `service/providers/arcgis.py:ArcgisProvider` реализует только `search_meta`, но не `get_image_meta`.
- Поэтому используется `service/providers/base.py:ProviderBase.get_image_meta`, возвращающий `[]` для неподдерживаемой операции.
- В отличие от ArcGIS, `OrbviewProvider` реализует поиск по external ID.

Доказательства: [диагностика ID lookup, job 149067](https://git.idono.work/geoalert-projects/map-flow/mapflow-platform-kubernetes/-/jobs/149067)
и [проверка ArcGIS-провайдера, job 149068](https://git.idono.work/geoalert-projects/map-flow/mapflow-platform-kubernetes/-/jobs/149068).
Задания выполнялись в отдельной ветке `codex/mcp-metadata-diagnostics`, без merge
в main и без изменений deployment или пользовательских данных.

Сверка свежего `mapflow-adk-agent` показывает отдельный metadata-вызов к старому
`/rest/catalog/meta/{image_id}` и выбор снимка по уже полученной выдаче поиска.
Клиент показывает выбранный снимок через `/catalog/{imageId}`. Успешные поиск,
выбор и обработка не подтверждают реализацию ArcGIS lookup по ID.

По решению пользователя отсутствие ArcGIS lookup по ID пока рассматривается как
ожидаемое ограничение; расширение сервиса не выполняется. Если поддержка этого
сценария понадобится, необходимо реализовать `ArcgisProvider.get_image_meta` через
существующий ArcGIS request service и mapper и проверить ID/zoom. Репозиторий по пути образа
`geoalert-projects/white-maps-platform/cg-mosaic-search` недоступен через GitLab
API и Git SSH; реализация и её выкладка пока не выполнены.

## Источники и границы проверки

- MCP: `main`, `9b5998a`, после fetch и fast-forward из `origin/main`.
- WM backend: свежий `origin/master`, `aee37dd64feab13bdf2a7ebaf0beb91aadfda75c` (2026-10-13), репозиторий `white-maps-backend`. Проверялись исходники этого коммита, извлечённые отдельно; рабочая ветка backend не изменена.
- Data Catalog: [OpenAPI staging](https://whitemaps-staging.mapflow.ai/rest/rasters/openapi.json), HTTP 200, получена 2026-10-14. Проверяемая выдержка сохранена в `evidence/data-catalog-mosaics.openapi.json`. Это контракт staging, не подтверждение версии production.
- Маршрутизация: `mapflow-platform-kubernetes/charts/mapflow/templates/ingress-api.yaml`: `/rest` → WM, `/rest/rasters` → Data Catalog.
- Агент: `mapflow-adk-agent/app/tools.py`, `app/mapflow_client.py`; клиент: `mapflow-client/src/types/mosaic.ts`, `src/shared/api/client/index.ts` — вспомогательная проверка использования API.

Локальный `data-catalog` находится на старом коммите `b33a43a`; обновление remote завершилось ошибкой доступа/отсутствия проекта. Поэтому старые исходники не считаются доказательством текущего контракта. Запросы к пользовательским данным, запуск обработок и скачивание чужих результатов не выполнялись. Проверка исходников и схем не заменяет интеграционные проверки с тестовым аккаунтом.

Пути Scala ниже относительно `src/main/scala/io/geoalert/mapflow/` в указанном коммите WM. Проверка воспроизводится через `git show aee37dd6:<полный путь>`.

## Подтверждённые API

### Проекты

Источник: `rest/ProjectResource.scala`, `rest/json/ProjectJson.scala`, `graphql/args/project/ProjectFilters.scala`, `repo/ProjectRepo.scala`, `service/ProjectService.scala`.

| Операция | REST | Вход | Ответ |
|---|---|---|---|
| Страница проектов | `POST /rest/projects/page` | JSON: `offset?`, `limit?`, `filter?`, `sortBy?`, `sortOrder?` | `{results: Project[], total, count}` |
| Проект по ID | `GET /rest/projects/{projectId}` | UUID | `Project` |
| Проект по умолчанию | `GET /rest/projects/default` | — | `Project` |
| Все проекты | `GET /rest/projects` | — | `Project[]`; в MCP использовать страницу |
| Страница обработок проекта | `POST /rest/projects/{projectId}/processings/v2/page` | `ProcessingFilters` | `{results: ProcessingV2[], total, count}` |

`filter` ищет по имени проекта или email участника, а не только по имени. `sortBy`: `NAME | CREATED | UPDATED`; `sortOrder`: `ASC | DESC`. MCP всегда передаёт лимит и сортировку, не полагаясь на неограниченные backend defaults.

Project содержит `id`, `name`, `description`, `isDefault`, `created`, `updated`, `area`, `processingCounts`, `workflowDefs`, `starred` и дополнительные поля. Площадь — м². В компактный ответ MCP не включать полный объект владельца и состав участников без необходимости.

Создание, изменение, архивирование, sharing и публикация проектов существуют, но не входят в первый набор MCP. Для запуска достаточно существующего или default-проекта.

### Мозаики / My Imagery

Это публичные пользовательские endpoints Data Catalog, не внутренние `/api/mosaic/*` с сервисными полномочиями.

| Операция | REST | Вход | Ответ |
|---|---|---|---|
| Страница мозаик | `GET /rest/rasters/mosaic/page` | query: `limit=20` (1–100), `offset=0` (≥0), `sort=created_at`, `order=desc`, `tags?` (повторяемый query), `name_contains?` (1–255 символов) | `{items, limit, offset, total, has_next}` |
| Мозаика по ID | `GET /rest/rasters/mosaic/{mosaicId}` | UUID | `MosaicReturnSchema`; схема также допускает объект `{message}` |
| Статус мозаики | `GET /rest/rasters/mosaic/{mosaicId}/status` | UUID | счётчики и `images[]` |

Сортировка мозаик: `created_at | name | size_in_bytes`, направление `asc | desc`. Клиент описывает `name_contains` как поиск по имени мозаики или имени вложенного файла; сама OpenAPI подтверждает параметр и ограничения, но не точную семантику поиска. Эту семантику ещё проверить интеграционно.

Мозаика: `id`, `name`, `tags` (nullable), `created_at`, `rasterLayer`, `footprint` (строка), `sizeInBytes`, `status_summary`. Исторический backend отдаёт footprint как WKT; клиент использует преобразователь. MCP должен вернуть проверенный GeoJSON `geometry` или `null` с предупреждением при непонятном/пустом footprint, а не передавать строку туда, где требуется GeoJSON. OpenAPI не фиксирует кодирование строки.

Статус: `total_images`, `ready_images`, `pending_images`, `in_progress_images`, `failed_images`, `loading_images` (default 0), `tiles_ready_images`, `images[]`. В изображениях есть `image_id`, `filename`, `preprocessing_status`, `preprocessing_error?`, `data_available`, `tiles_ready?`, `uploaded_at`, `state?`.

Целевая консервативная проверка перед запуском: есть готовые изображения; нет pending/in-progress/loading. Частичные ошибки возвращать явно. Готовность тайлов показывать отдельно от готовности данных. Это политика MCP, а не boolean из OpenAPI; перед реализацией проверить сочетания счётчиков на реальных тестовых мозаиках. Существующая проверка агента не учитывает `loading_images`, копировать её без изменений нельзя.

### Результаты

Источники: `rest/ProcessingFileRoutes.scala`, `service/ResultService.scala`, `rest/ResultStatisticsResource.scala`, `rest/json/ResultStatisticsJson.scala`.

| Операция | REST | Контракт |
|---|---|---|
| Текущий векторный результат | `GET /rest/processings/{processingId}/result` | необязательный query `aoiId: UUID`; поток GeoJSON |
| Исходный векторный результат | `GET /rest/processings/{processingId}/result/original` | тот же query; исходный слой/ревизия по логике backend |
| Статистика | `GET /rest/processings/{processingId}/statistics` | JSON, проверка доступа к проекту |

Скачивание возвращает chunked `application/octet-stream`, `Content-Disposition: attachment; filename=features.geojson`. Здесь нет параметра `format`, готовой подписанной ссылки, экспорта SHP/GPKG или скачивания выходного растра. Метаданные растрового слоя из `get-processing` не означают наличие API экспорта GeoTIFF. Скачивание конкретной ревизии слоя существует отдельно, но в первый набор не входит.

В проверенном master маршруты `result` и `result/original` выполняют аутентификацию, но отбрасывают actor. `ResultService` читает processing без user scope; при `aoiId` выбирает AOI без проверки принадлежности указанному processing. Это обнаружение по исходникам, не подтверждённая эксплуатацией уязвимость production. До включения скачивания нужны исправление/проверка доступа в backend и тесты чужого processing/AOI. Нельзя выдавать URL этих endpoints как публичную ссылку.

Статистика: `processingId`, `status` (`READY | COMPUTING | FAILED`), `computedAt?`, `wdName`, `isDefault`, `totalCount`, `totalArea?`, `aoiArea`, `groups[]` с классами. Площадь — м², длина — метры. Нулевые числа при COMPUTING/FAILED не означают пустой результат. Группы могут перекрываться; площадь не является автоматически площадью объединения. Числа относятся к текущему слою и меняются после редактирования.

## Целевой набор v1: 17 инструментов

Имена инструментов — существующий `kebab-case`, параметры — `camelCase`. `?` означает необязательный параметр. UUID проверяются как UUID, catalog image ID — непрозрачная строка. Никакого неявного «текущего проекта/AOI/снимка» в MCP.

Общие параметры страниц: `limit?: integer = 20` (1–100), `offset?: integer = 0` (≥0). Общий ответ страниц MCP: `{items, total, count, limit, offset, hasNext}`; это нормализация REST-ответов, а не их исходная форма. Полные геометрии не включаются в списки.

| № | Tool | Входные параметры | Основной результат |
|---|---|---|---|
| 1 | `list-models` | нет | модели, ID, имя, описание, блоки и доступные ограничения |
| 2 | `list-imagery-sources` | нет | доступные провайдеры, zoom/цены, preview metadata |
| 3 | `get-limits` | нет | свежие лимиты и баланс, без кеширования баланса |
| 4 | `list-projects` | `query?: string`, `limit?`, `offset?`, `sortBy?: NAME|CREATED|UPDATED = UPDATED`, `sortOrder?: ASC|DESC = DESC` | страница компактных проектов; `query` → REST `filter` |
| 5 | `get-project` | `projectId: UUID | "default"` | проект; default разрешается в реальный UUID |
| 6 | `list-mosaics` | `nameContains?: string` (1–255), `tags?: string[]`, `limit?`, `offset?`, `sortBy?: created_at|name|size_in_bytes = created_at`, `sortOrder?: asc|desc = desc` | страница мозаик с размером и сводным статусом |
| 7 | `get-mosaic` | `mosaicId: UUID` | метаданные, geometry, bbox/площадь при валидной геометрии, preview, сводный статус |
| 8 | `get-mosaic-status` | `mosaicId: UUID`, `includeImages?: boolean = false` | все счётчики, вычисленная готовность, предупреждения; подробности изображений по запросу |
| 9 | `list-processings` | `projectId: UUID`, `query?: string`, `statuses?: ProcessingStatus[]`, `dateFrom?: ISO instant`, `dateTo?: ISO instant`, `limit?`, `offset?`, `sortBy?: NAME|CREATED|COMPLETED|STATUS|PROGRESS|COST|AREA|PROVIDER = CREATED`, `sortOrder?: ASC|DESC = DESC` | страница обработок; `query` → `terms`; даты → `dateFrom/dateTo` |
| 10 | `get-processing` | `processingId: UUID` | состояние, прогресс, источник, стоимость, метаданные слоёв, сообщения |
| 11 | `get-processing-statistics` | `processingId: UUID` | status, computedAt, totals, groups/classes; явные `areaM2/areaKm2`, `lengthM/lengthKm` |
| 12 | `search-imagery-catalog` | `geometry: AOI`, фильтры ниже | страница снимков и предупреждения провайдеров; никакого сохранения выбора |
| 13 | `get-image-metadata` | `imageId: string` | метаданные каталожного снимка; не ID изображения My Imagery |
| 14 | `get-geoboundary` | `query: string`, `bufferMeters?: number ≥ 0` | GeoJSON, имя, bbox, площадь, фактически применённый буфер |
| 15 | `buffer-aoi` | `geometry: GeoJSON geometry`, `distanceMeters: number > 0` | новая polygonal geometry, bbox, площадь; вход не изменяется |
| 16 | `calculate-cost` | `wdName: string`, ровно одно из `geometry: AOI` / `areaSqKm: number > 0`, `source?: Source`, `blocks?: Block[]`, `inferenceParams?: Record<string,string>` | `cost`, `dataCost`, `processingCost`, `unit: "credits"`, признак предварительной оценки |
| 17 | `start-processing` | `name: string` (1–128), `wdName: string`, `geometry: AOI`, `source: Source`, `projectId?: UUID`, `blocks?: Block[]`, `inferenceParams?: Record<string,string>`, `meta?: Record<string,string>` | ID, projectId, status, cost, метаданные слоёв |

`ProcessingStatus`: `UNPROCESSED | PENDING | IN_PROGRESS | OK | FAILED | CANCELLED | REFUNDED | AWAITING`. Backend также умеет фильтровать по архиву, пользователям, командам и review — это не включаем в MCP v1. Project-scoped endpoint не должен получать произвольные `projectIds` из MCP.

`AOI`: валидный непустой GeoJSON Polygon/MultiPolygon, WGS84, координаты `[longitude, latitude]`; проверка квот остаётся в WM backend. `areaLimit` — накопительная квота аккаунта (BillingService.checkRemainingArea), а не предел площади одной AOI; не сравнивать её напрямую с площадью запуска. Для точек/линий геопоиска требуется буфер. Если буфер не задан и найден не полигон, вернуть требование указать его вместо неявных 25/100 метров из агента. Не упрощать расчётную геометрию молча.

### Источник и стоимость

`Source` — ровно один вариант:

```text
{ type: "provider", name: string, zoom?: integer }
{ type: "catalog", dataProvider: string, imageIds: nonempty string[], zoom?: integer }
{ type: "myImagery", mosaicId: UUID }
{ type: "myImagery", imageId: UUID }
{ type: "userDefined", url: XYZ-template, zoom?: integer, crs?: string }
```

Преобразование: provider → `params.sourceParams.dataProvider.{providerName,zoom}`; catalog → `imagerySearch.{dataProvider,imageIds,zoom}`; myImagery → `myImagery.{mosaicId}`. Внешние строки провайдеров проверять по поддерживаемым backend значениям; не молча удалять неизвестные фильтры. `Block = {name: string, enabled: boolean}`.

Для отдельного снимка расчёт и запуск передают `myImagery.imageIds: [imageId]`. Для Custom XYZ оба передают `userDefined` с `sourceType: "XYZ"`, исходным шаблоном URL и указанными zoom и CRS.

Стоимость получать через `POST /rest/processing/cost/details/v2`: `{dataCost, processingCost}`, `cost` — их сумма. `wdName` разрешать в `wdId` через доступные модели. Источники: `rest/CostCalculatorResource.scala`, `rest/json/CalculateCostInput.scala`, `model/SourceParams.scala`, `model/ProcessingParams.scala`, `rest/json/ProcessingJson.scala`.

Оценка только по `areaSqKm` или без source — предварительная, не основание для подтверждения конкретного запуска. Для каталога и My Imagery требовать geometry. Перед запуском клиент показывает стоимость той же конфигурации и получает подтверждение пользователя; простой параметр `confirmed: true` от LLM не является доказательством согласия. На timeout запуска нельзя автоматически повторять POST: backend-idempotency этим аудитом не подтверждена.

Существующий вход `dataProvider: {name, zoom}` сохранить временным alias для provider source. Одновременные `source` и `dataProvider` отклонять. `meta` и `inferenceParams` в текущем MCP допускают произвольные значения, но WM ожидает строки: целевая схема должна быть уже, без неявной сериализации объектов.

### Ссылки и управление проектами

`MAPFLOW_WEB_URL` — обязательный HTTP(S) origin веб-клиента, без credentials, пути, query и fragment. Значение проверяется при запуске; домен не выводится из API URL. Проекты в `list-projects`, `get-project`, `create-project`, `update-project` содержат `url = {origin}/projects/{id}`. Обработки в `list-processings`, `get-processing`, `start-processing` содержат `url = {origin}/projects/{projectId}?processing={id}`. Без достоверного projectId возвращается `url: null`. Ссылки не предоставляют публичного доступа и не заменяют авторизацию.

- `update-project`: `{projectId: UUID, name?: string (1–128 после trim), description?: string (0–1024)}`. Требуется хотя бы одно изменяемое поле; null и неизвестные поля отклоняются. `PUT /rest/projects/{id}` отправляет только переданные поля. Пустое описание очищает текст. Ответ проверяется на совпадение ID и изменённых значений.
- `delete-project`: `{projectId: UUID}`. Сначала читается проект, проверяются ID и обязательный `isDefault`; default-проект отклоняется до DELETE. `DELETE /rest/projects/{id}` должен подтвердить успех JSON-строкой `"OK"`. Результат: `{projectId, name, archived: true}`. Backend проверяет права владельца, архивирует проект/обработки/шаблоны и отменяет running workflows.
- Оба tools имеют `readOnlyHint=false`, `destructiveHint=true`, `idempotentHint=true` (повтор не создаёт сущности; повторное удаление может вернуть 404). Неизвестный результат PUT/DELETE при timeout, HTTP 5xx или неверном ответе не считается успехом и не повторяется автоматически. Проверки выполняются существующим транспортом; отдельной реализации авторизации нет.

### Управление мозаиками, обработками и получение AOI

| MCP | Запрос Mapflow | Поведение |
|---|---|---|
| `update-mosaic` | `PUT /rest/rasters/mosaic/{id}` | Data Catalog требует имя и полный список тегов. Для частичной правки MCP предварительно читает второе поле через GET. Между чтением и записью возможна конкурентная правка. Пустой список очищает теги. |
| `delete-mosaic` | `DELETE /rest/rasters/mosaic/{id}` | Архивирует мозаику и снимки. Хранилище очищается асинхронно. |
| `update-processing` | `PUT /rest/processings/{id}` | Передаёт только указанные имя и описание. |
| `delete-processing` | `DELETE /rest/processings/{id}` | Архивирует обработку и отменяет активные workflows. |
| `get-processing-aois` | `GET /rest/processings/{id}/aois` | Backend отдаёт весь список. MCP сортирует по ID, применяет limit/offset и возвращает geometryId для каждого валидного контура на странице. |


Контракты сверены с `ProjectResource`, `ProjectService`, `ProjectRepo`, `ProjectValidations`, `ProcessingService.archiveProcessingsUnsafe` и маршрутом `processing-card` веб-клиента.

### Lab-модели

Контракт проверен по backend `origin/master` `95b08b09`, `docs/lab-configs.md`, `LabConfigResource`, `WorkflowDefService` и `WorkflowDefRepo`.

- `list-models`, расчёт и запуск используют объединение `/rest/user/status.models` и `/rest/models/lab[].workflowDef`. Запросы выполняются параллельно; дедупликация по ID, свежий Lab-каталог имеет приоритет. Lab-записи из кэша аккаунта, отсутствующие в свежем каталоге, исключаются. Ошибка каталога не превращается в успешный неполный список; неоднозначное имя не выбирается произвольно.
- Расчёт стоимости доступен без активации и остаётся read-only. Перед платным запуском, после проверки входных параметров и готовности мозаики, модель `kind=lab` автоматически добавляется в проект через существующий `POST /rest/projects/{projectId}/models/{id}`. Если она уже в `workflowDefs`, повторный POST не нужен. Отсутствующий `projectId` разрешается через `/rest/projects/default`, полученный UUID используется и для привязки, и для запуска.
- При явном `displayProperties.models` ID добавляется в этот список, остальные свойства сохраняются. `null` и `"all"` не переписываются. Настройки аккаунта (`/models/lab/{id}/account`) не меняются; новых MCP tools нет.
- Ошибка чтения/привязки/обновления фильтра останавливает выполнение до платного запроса. Привязка идемпотентна в БД (`ON CONFLICT DO NOTHING`). После сбоя запуска она сохраняется; платный POST автоматически не повторяется.
- Подготовка одного проекта сериализована между клиентами внутри процесса MCP. API обновляет `displayProperties` целиком и не предоставляет conditional update: одновременное редактирование из веба или другого процесса может конкурировать с этим PUT. Для полной защиты нужен атомарный backend API изменения выбора моделей. Изменение backend в эту реализацию не входит.

### Фильтры каталога

Дополнительно к `geometry`: `acquisitionDateFrom?`, `acquisitionDateTo?` (ISO instant или YYYY-MM-DD; дату разворачивать в UTC начало/конец суток), `maxCloudCover?` (0–100), `minResolution?`, `maxResolution?` (метры/пиксель > 0), `minOffNadirAngle?`, `maxOffNadirAngle?` (градусы, политика MCP 0–90), `minAoiIntersectionPercent?` (0–100), `dataProviders?: string[]`, `hideUnavailable?: boolean = true`, `limit?`, `offset?`, `sortBy?: ACQUISITION_DATE|CLOUD_COVER|OFF_NADIR_ANGLE|PIXEL_RESOLUTION|SAT_ID|ZOOM|PROVIDER_NAME = CLOUD_COVER`, `sortOrder?: ASC|DESC = ASC`.

REST: `POST /rest/catalog/meta`, geometry → `aoi`. Источник: `rest/json/ImageCatalogRequestJson.scala`. Нижние границы должны быть ≤ верхних. Backend также поддерживает `productTypes` и `returnErrors`; не добавлять пользовательские knobs без отдельного сценария. Политику получения и нормализации частичных ошибок провайдеров определить при реализации. Не копировать загрузку до 1000 снимков из агента ради отображения первых 20.

## Получение GeoJSON

`get-processing-result(processingId: UUID, variant?: "current" | "original" = "current")`.

Требуется backend с проверкой actor на download endpoints; она подтверждена в коде duty-тега `a5b00a4d`. MCP дополнительно делает свежий user-scoped `GET /rest/processings/{id}/v2`, проверяет ID и статус `OK`, затем скачивает результат с теми же credentials. `aoiId` не открывается.

Ответ: `{processingId, variant, format:"geojson", fileName, mimeType, resourceUri, sizeBytes}` и embedded MCP resource с текстом GeoJSON. URI идентифицирует вложенный ресурс: это не публичный URL и не отдельный `resources/read` endpoint. Сервер не хранит файлы, поэтому TTL отсутствует; клиент может сохранить ресурс под `fileName`.

Лимит 5 MiB проверяется по реально прочитанным байтам, включая chunked ответы. Превышение отменяет stream с `RESULT_TOO_LARGE`; полный файл следует скачать в Mapflow. Тайм-аут транспорта — 30 секунд. Невалидный JSON/FeatureCollection и обрыв стрима дают явную ошибку без частичного файла. Тесты проверяют отказ при 403/404, незавершённой обработке, чужом AOI-параметре, некорректном ответе и превышении размера. Живая проверка новых исправлений ещё не выполнена: локальный API-токен получает 401 на duty.

Растровый экспорт, произвольные форматы, исторические ревизии и spatial query результатов сюда не входят.

## Что не включать

- `save_*`, память пользователя, открытый processing карты, состояние чата — остаются в агенте/клиенте.
- `query-mapflow-docs` — отдельное необязательное расширение: требует внешнего провайдера поиска документации; не блокирует runtime MCP.
- `compare-processing-options` — пока композиция поиска + нескольких расчётов, не отдельный tool.
- `validate-processing` — проверки общие для estimate/start; отдельный tool только при появлении самостоятельного сценария.
- Создание/удаление/публикация проектов, загрузка/удаление мозаик, отмена и редактирование обработок — вне v1.

## Проверки при реализации

- Контрактные fixtures проектов: фильтр, пустая страница, сортировка, доступный default, отказ доступа. Отдельно проверить `total` при offset за концом выдачи.
- Мозаики: страница, nullable tags, WKT/пустой footprint, ошибочный объект при HTTP 200, partial failure, loading, независимая готовность тайлов.
- Общий source builder для estimate/start; одинаковые blocks/inferenceParams; невалидные сочетания источников отклоняются.
- Статистика READY с нулём отличается от COMPUTING/FAILED; единицы преобразуются без потери исходных значений.
- Проверить `tools/list`, входные/выходные схемы и ошибки `isError` через MCP, а не только прямые REST mocks.
- После изменений кода обязательны `bun validate` и подходящие `bun test`. При реализации проверки выполняются; платные интеграционные запуски не входят в локальные тесты.

### ArcGIS metadata lookup: MCP contract, 2026-11-10

`get-image-metadata` with `dataProvider=arcgis_world_imagery` returns
`UNSUPPORTED_OPERATION` before contacting the backend. ArcGIS lookup by ID remains
unsupported; use metadata from `search-imagery-catalog`, repeating the same area
and filters when needed. Without `dataProvider`, the MCP cannot infer the provider
from an opaque image ID and retains the ordinary lookup behavior. Other providers
retain their existing routing, `NOT_FOUND`, and `AMBIGUOUS_IMAGE` errors.

### GeoJSON client compatibility, 2026-11-12

`get-processing-result` defaults to `delivery=resource`: metadata plus an embedded
MCP resource containing the complete GeoJSON. Save its contents using `fileName`
and provide the `.geojson` file to the user instead of pasting it into the conversation.
Use explicit `delivery=text` only for clients unable to consume embedded resources
or when inline text is specifically required. Text delivery always includes a warning:
it consumes model context and may be truncated by the client, so verify completeness
before saving. Embedded resources may also consume context depending on the client.
The file is emitted once and is omitted from structured metadata. The client saves
the file; the resource URI is not a public download URL.

`maxResultBytes` bounds the UTF-8 file size: default 65536, maximum 5242880.
Larger files require an explicit larger limit and include a context-size
warning. Oversized responses fail without partial GeoJSON. The access/status
check, authorized transport and backend file Accept header remain unchanged.
Client-specific UI verification must be recorded separately from contract tests.
