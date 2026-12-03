# Balans AI

Moliyaviy boshqaruv platformasi: buxgalteriya, moliya, sotuv va xarid, ombor, ishlab chiqarish, HR, soliqlar va AI CFO — barchasi jonli ma’lumotlardan ishlaydi (Next.js App Router, SQLite orqali `better-sqlite3`).

## Ishga tushirish

```bash
npm ci
npm run dev            # http://localhost:3000
npm run build && npm run start
```

Ma’lumotlar bazasi birinchi ishga tushirishda `data/balans.db` ichida yaratiladi va demo ma’lumotlar bilan to‘ldiriladi.

```bash
npm run db:seed        # demo ma’lumotlarni qayta yaratish (--reset)
npm run test:integrity # buxgalteriya yadrosi tekshiruvlari
npm run typecheck
```

## Marshrutlar

| Manzil | Bo‘lim |
| --- | --- |
| `/` | Kirish nuqtasi: sessiya bo‘lsa `/dashboard`, bo‘lmasa `/login` |
| `/login`, `/register` | Kirish va ro‘yxatdan o‘tish (`/signup` → `/register`) |
| `/app` | Ilova kirish nuqtasi (boshqaruv paneli) |
| `/dashboard`, `/ai-cfo`, `/analytics`, `/reports`, `/approvals` | Boshqaruv |
| `/sales`, `/purchases`, `/orders`, `/payments`, `/customers`, `/products`, `/invoices` | Savdo va xarid |
| `/inventory`, `/manufacturing` | Ombor va ishlab chiqarish |
| `/accounting`, `/finance`, `/taxes`, `/assets` | Moliya |
| `/hr`, `/projects`, `/documents` | Tashkilot |
| `/notifications`, `/settings` | Tizim |

Eski `/app/<bo‘lim>` manzillari 308 yo‘naltirish bilan yangi manzilga o‘tadi (`/app/ai` → `/ai-cfo`, `/app/production` → `/manufacturing`).

## Muhit o‘zgaruvchilari

| O‘zgaruvchi | Vazifasi |
| --- | --- |
| `AUTH_SECRET` | Sessiya cookie’sini imzolash kaliti. Ishlab chiqarishda albatta o‘rnating (bo‘lmasa rivojlantirish kaliti ishlatiladi). |
| `DATABASE_PATH` | SQLite fayli manzili (standart: `data/balans.db`). |
| `AI_API_KEY` yoki `OPENAI_API_KEY` | AI CFO uchun ixtiyoriy LLM kaliti. Bo‘lmasa AI CFO qoidaga asoslangan demo rejimda ishlaydi. |
| `AI_BASE_URL`, `AI_MODEL` | LLM provayderi manzili va modeli. |
| `APP_TIMEZONE`, `NEXT_PUBLIC_APP_TIMEZONE` | Ilova vaqt zonasi (standart: `Asia/Tashkent`). |

## Vercel’da joylashtirish

Qo‘shimcha konfiguratsiya fayli kerak emas: Vercel loyihani Next.js sifatida aniqlaydi (build `next build`, chiqish `.next`, ildiz katalog — repo ildizi). Serverless muhitda loyiha katalogi faqat o‘qish uchun bo‘lgani sababli ma’lumotlar bazasi vaqtinchalik katalogda (`/tmp/balans.db`) yaratiladi va har bir yangi instansiyada demo ma’lumotlar qayta tiklanadi. Doimiy ma’lumotlar uchun tashqi ma’lumotlar bazasi kerak.
