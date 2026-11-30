# کاوشگر بازار آمریکا · v0.1.0

افزونهٔ مستقل کروم برای شناخت شرکت‌های آمریکا، با رابط فارسی راست‌به‌چپ. نسخهٔ اول نام، بورس و شناسهٔ CIK، صنعت، پایان سال مالی، پیوند گزارش‌های رسمی و آخرین قیمت جلسهٔ عادی را نشان می‌دهد. تحلیل صورت‌های مالی و ارزش‌گذاری هنوز پیاده نشده‌اند. این ابزار آموزشی است، توصیهٔ خرید یا فروش نیست و هیچ سفارشی ثبت نمی‌کند.

## نصب روی ویندوز

```powershell
git clone --branch arena/7702330c-us-market-hunter https://github.com/as3800506-ai/US-MARKET-HUNTER.git C:\arena_projects\US-Market-Hunter
```

در `chrome://extensions`، **Developer mode** را روشن کنید، **Load unpacked** را بزنید و پوشهٔ `C:\arena_projects\US-Market-Hunter` را انتخاب کنید. به Node.js برای استفاده از افزونه نیاز نیست. از آیکون افزونه وارد شوید، «خودآزمایی منابع» را اجرا کنید و `AAPL` را جست‌وجو کنید. اگر SEC درخواست مرورگر را رد کرد، ایمیل تماس را در خود افزونه وارد کنید و پس از مکث یک‌دقیقه‌ای دوباره خودآزمایی را اجرا کنید. ایمیل را در گفتگو یا مخزن وارد نکنید.

**قیمت واقعی، اما تأخیر دقیق ۱۶ دقیقه تضمین نمی‌شود.** Yahoo Finance بدون کلید استفاده می‌شود. زمان ثبت قیمت به وقت نیویورک و سن آن هنگام نمایش مشخص است؛ سن قیمت (به‌ویژه هنگام تعطیلی بازار) با تأخیر انتشار یکی نیست. هنگام خطا قیمت جایگزین ساختگی نمایش داده نمی‌شود. اتصال زنده به منابع باید روی رایانهٔ شما آزموده شود.

## به‌روزرسانی

```powershell
powershell -ExecutionPolicy Bypass -File C:\arena_projects\US-Market-Hunter\tools\update.ps1
```

این دستور آزمون واحد را نیز اجرا می‌کند (Node.js 22.17 یا جدیدتر از شاخهٔ 22، یا Node.js 24؛ با `-NoTest` می‌توان از آزمون گذشت). سپس در `chrome://extensions` روی **Reload** افزونه بزنید و تب آن را Refresh کنید.

## ضبط دادهٔ واقعی برای مرحلهٔ بنیادی

```powershell
powershell -ExecutionPolicy Bypass -File C:\arena_projects\US-Market-Hunter\tools\record-fixtures.ps1
```

پاسخ‌های SEC برای AAPL، MSFT، JPM و XOM در `C:\arena_projects\US-Market-Hunter\.cache\recorded` ذخیره می‌شوند و خودکار به مخزن فرستاده نمی‌شوند.

## آزمون توسعه

```powershell
Set-Location C:\arena_projects\US-Market-Hunter
npm test
npm ci
$env:CHROME_PATH = "$env:ProgramFiles\Google\Chrome\Application\chrome.exe"
npm run test:e2e
```

`CHROME_PATH` باید مسیر Chrome نصب‌شده روی سیستم باشد. روی لینوکس بدون این متغیر از Chromium بسته‌بندی‌شده استفاده می‌شود (نیازمند کتابخانه‌های NSS/NSPR). آزمون مرورگر پیام‌های افزونه را شبیه‌سازی می‌کند؛ جایگزین آزمون افزونهٔ نصب‌شده با شبکهٔ واقعی نیست.
