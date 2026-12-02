# Streaky

В [streaky-app/](streaky-app/) находится рабочее приложение. Команды Git можно выполнять из корня репозитория, а команды Docker запускай из папки приложения. Инструкции по запуску хранятся в [streaky-app/README.md](streaky-app/README.md).

- `media/` — исходные изображения и промоматериалы.
- `archives/deploy/` — архивы деплоя.
- `coursework/` — материалы курсовой.
- `legacy/Streaky-site/` — исходники прежней версии сайта.

## Запуск после клонирования

```bash
cd streaky-app
docker compose -f compose.local.yaml up --build
```

Игра откроется по адресу [http://localhost:8000](http://localhost:8000).
