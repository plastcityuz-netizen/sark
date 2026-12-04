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
npm run db:reset       # bazani tozalab, demo ma’lumotlarni qayta yaratish
npm run typecheck
npm run test:integrity # buxgalteriya yadrosi tekshiruvlari (43 ta)
npm run test:api       # API smoke testi (59 ta) — server ishlab turishi kerak
```

`test:api` ishlaydigan serverga so‘rov yuboradi: `API_BASE=http://127.0.0.1:3000 npm run test:api`.

## Imkoniyatlar

- **Buxgalteriya yadrosi**: ikki tomonlama yozuv, hisoblar rejasi, davr yopilishi, bank moslashtirishi, moliyaviy hisobotlar.
- **Modullar**: sotuv, xarid, buyurtmalar, to‘lovlar, ombor, ishlab chiqarish, HR, soliqlar, aktivlar, loyihalar, hujjatlar, tasdiqlar.
- **AI CFO**: savolga javob, tahlil, prognoz va tavsiyalar; Gemini ulanganda tool-calling, oqimli javob va ovozli yordamchi.
- **3D yordamchi**: sakkiz holatli robot (`idle`, `listening`, `thinking`, `speaking`, `happy`, `error`, `warning`, `sleeping`); WebGL bo‘lmaganda rasm zaxirasi ko‘rsatiladi.
- **Interfeys**: tungi va kunduzgi mavzu (tanlov brauzerda saqlanadi), shisha panellar, mobil moslashuv.
- **Obuna va to‘lovlar**: to‘rt tarif, promo-kodlar, Click/Payme (sandbox), to‘lov webhook’i, hisob-fakturalar.
- **Yetkazib berish**: haydovchi biriktirish, holat tarixi, foto/imzo/hujjat dalillari.
- **Xavfsizlik**: 11 rol, 44 ta ruxsat, email tasdiqlash, parolni tiklash, rate-limit.

## Marshrutlar

| Manzil | Bo‘lim |
| --- | --- |
| `/` | Kirish nuqtasi: sessiya bo‘lsa `/dashboard`, bo‘lmasa `/login` |
| `/login`, `/register` | Kirish va ro‘yxatdan o‘tish (`/signup` → `/register`) |
| `/forgot-password`, `/reset-password`, `/verify-email` | Parolni tiklash va emailni tasdiqlash |
| `/dashboard`, `/ai-cfo`, `/analytics`, `/reports`, `/approvals` | Boshqaruv |
| `/sales`, `/purchases`, `/orders`, `/payments`, `/customers`, `/products`, `/invoices` | Savdo va xarid |
| `/inventory`, `/manufacturing` | Ombor va ishlab chiqarish |
| `/accounting`, `/finance`, `/taxes`, `/assets` | Moliya |
| `/hr`, `/projects`, `/projects/[id]`, `/documents` | Tashkilot |
| `/notifications`, `/settings`, `/subscription` | Tizim |

Eski `/app/<bo‘lim>` manzillari 308 yo‘naltirish bilan yangi manzilga o‘tadi (`/app/ai` → `/ai-cfo`, `/app/production` → `/manufacturing`).

## Demo hisoblar

Sessiyasiz kirilganda middleware vaqtinchalik demo direktor sessiyasini beradi (`DEMO_MODE=0` bilan o‘chiriladi). Kirish sahifasidagi demo hisoblar paroli `Balans2026!`: `direktor@balans.uz`, `buxgalter@balans.uz`, `hisobchi@balans.uz`, `sotuv@balans.uz`, `ombor@balans.uz`, `hr@balans.uz`, `kassir@balans.uz`, `haydovchi@balans.uz`, `auditor@balans.uz`, `xodim@balans.uz`, `admin@balans.uz`.

## Muhit o‘zgaruvchilari

| O‘zgaruvchi | Vazifasi |
| --- | --- |
| `AUTH_SECRET` | Sessiya cookie’sini imzolash kaliti. Ishlab chiqarishda albatta o‘rnating (bo‘lmasa rivojlantirish kaliti ishlatiladi). |
| `DATABASE_PATH` | SQLite fayli manzili (standart: `data/balans.db`). |
| `DEMO_MODE` | `0` — sessiyasiz tashrifchilar demo sessiya olmaydi, `/login` sahifasiga o‘tadi. |
| `APP_URL` | Emaildagi havolalar uchun tashqi manzil (bo‘lmasa so‘rov manzili ishlatiladi). |
| `APP_TIMEZONE`, `NEXT_PUBLIC_APP_TIMEZONE` | Ilova vaqt zonasi (standart: `Asia/Tashkent`). |
| `AI_API_KEY` yoki `OPENAI_API_KEY` | AI CFO uchun ixtiyoriy LLM kaliti. Bo‘lmasa AI CFO qoidaga asoslangan demo rejimda ishlaydi. |
| `AI_BASE_URL`, `AI_MODEL` | LLM provayderi manzili va modeli. |
| `GEMINI_API_KEY` yoki `GOOGLE_API_KEY` | Gemini kaliti: tool-calling, oqimli javob, transkripsiya va nutq sintezisi. |
| `GEMINI_MODEL`, `GEMINI_BASE_URL` | Gemini chat modeli va manzili (standart: `gemini-3.8-flash`). |
| `GEMINI_TTS_MODEL`, `GEMINI_TTS_VOICE`, `GEMINI_TRANSCRIBE_MODEL` | Nutq sintezisi va transkripsiya sozlamalari. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM` | Email yuborish. Bo‘lmasa xatlar `email_outbox` jadvalida saqlanadi. |
| `EMAIL_PREVIEW` | `1` — tasdiqlash va tiklash havolalari javobda qaytariladi (faqat sinov uchun). |
| `CLICK_MERCHANT_ID`, `CLICK_SERVICE_ID`, `PAYME_MERCHANT_ID` | To‘lov tizimlari merchant kalitlari. |
| `PAYMENT_SANDBOX` | `0` — sandbox’siz ishlash; merchant kalitlari bo‘lmaganda standart holat sandbox. |
| `PAYMENT_WEBHOOK_SECRET` | `POST /api/webhooks/payment` imzosini tekshirish kaliti (`x-signature` = `paymentId:status:amount` HMAC-SHA256). |

## Vercel’da joylashtirish

Qo‘shimcha konfiguratsiya fayli kerak emas: Vercel loyihani Next.js sifatida aniqlaydi (build `next build`, chiqish `.next`, ildiz katalog — repo ildizi). Serverless muhitda loyiha katalogi faqat o‘qish uchun bo‘lgani sababli ma’lumotlar bazasi vaqtinchalik katalogda (`/tmp/balans.db`) yaratiladi va har bir yangi instansiyada demo ma’lumotlar qayta tiklanadi. Doimiy ma’lumotlar uchun tashqi ma’lumotlar bazasi kerak.
