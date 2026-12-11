# Plataforma de Gestão de Assiduidade — React + Cloudflare Workers + D1

Frontend React (Vite) e API (Hono) servidos pelo mesmo Worker; base de dados Cloudflare D1 (SQLite). Deploy automático via GitHub Actions.

## Base de dados no projeto
O esquema completo e os dados iniciais (departamentos, horários, configurações) estão em `migrations/0001_init.sql`, versionados no repositório.
Em cada deploy o GitHub Actions cria a base Cloudflare D1 (se não existir) e aplica as migrações. Novas alterações = novo ficheiro `migrations/0002_*.sql`.
(Um Worker não consegue ler um ficheiro .db do repositório; D1 é a base SQLite gerida pela Cloudflare, ligada ao Worker.)

## Publicar (GitHub → Cloudflare Worker)
1. Crie um repositório **privado** no GitHub e envie este projeto para o ramo `main`.
2. No GitHub: Settings → Secrets and variables → Actions, crie:
   `CLOUDFLARE_API_TOKEN` (permissões: Workers Scripts Edit, D1 Edit, Workers R2 Storage Edit), `CLOUDFLARE_ACCOUNT_ID`,
   `JWT_SECRET` (texto longo aleatório), `ADMIN_EMAIL`, `ADMIN_PASSWORD` (primeiro administrador, criado no primeiro acesso).
   Opcionais: `RESEND_API_KEY`, `MAIL_FROM` (e-mails de recuperação de palavra-passe e alertas), `TELEGRAM_BOT_TOKEN` (alertas por Telegram; o chat ID define-se em Configurações).
3. Faça push para `main` (ou execute o workflow manualmente): `deploy.yml` compila, cria a D1, aplica migrações, publica e define os segredos.

## Desenvolvimento local
    npm install && cp .dev.vars.example .dev.vars
    npm run build && npm run migrate:local && npm run dev      # app em http://localhost:8787

## Backup
D1 tem Time Travel (restauro até 30 dias). Além disso, `backup.yml` exporta a base todas as semanas (artefacto privado — use repositório privado).

## Alertas automáticos
Cron de 15 em 15 min (wrangler.toml) cria alertas de "sem entrada" e "sem saída". Atrasos, duplicados, correções e justificações geram alertas no momento.

## Funcionalidades extra
- **Anexos, fotografias e logótipo** guardados no bucket R2 `assiduidade-files` (criado no deploy); máx. 5 MB, PNG/JPG/WEBP/PDF, acesso só com login. O logótipo aparece nos PDF.
- **Escalas rotativas**: Configurações → Escalas rotativas (ex.: `1,1,2,2,F,F` = dois dias do horário 1, dois do 2, duas folgas). Atribuição em Funcionários, com deslocamento em dias para desfasar equipas.
- **Alertas externos**: cada notificação é enviada também por e-mail (Resend) e Telegram se configurados em Configurações.
- **Faltas consecutivas**: alerta após N dias previstos sem registo nem justificação (por defeito 3). Preencha a data de admissão dos funcionários para evitar falsos alertas.
- Execução manual dos alertas (administrador): `POST /api/admin/run-checks`.

## Limitações conhecidas
Cron agendado e envio real por Resend/Telegram não testados fora do ambiente local; PDF sem gráficos; alerta de faltas consecutivas não considera turnos que começam depois da meia-noite.
