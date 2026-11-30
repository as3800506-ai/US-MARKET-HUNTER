# کاوشگر بازار آمریکا · v0.3.0

وب‌اپ فارسی راست‌به‌چپ برای شناخت شرکت‌های آمریکا. فعلاً فقط روی رایانهٔ خودتان اجرا می‌شود؛ نه نصب افزونه لازم است و نه خرید هاست. دریافت قیمت و گزارش تازه به اینترنت نیاز دارد. این ابزار آموزشی است و سفارش ثبت نمی‌کند.

## نخستین راه‌اندازی در ویندوز

ابتدا Git و Node.js 22.17 به بالا از شاخهٔ 22 یا Node.js 24 را نصب کنید. اگر مخزن را قبلاً دریافت کرده‌اید، به‌جای clone دستور بخش «به‌روزرسانی» را اجرا کنید.

```powershell
git clone --branch arena/7702330c-us-market-hunter https://github.com/as3800506-ai/US-MARKET-HUNTER.git C:\arena_projects\US-Market-Hunter
```

```powershell
powershell -ExecutionPolicy Bypass -File C:\arena_projects\US-Market-Hunter\tools\start.ps1
```

`http://127.0.0.1:3000` را در مرورگر باز کنید. نصب بسته‌های npm برای اجرای عادی لازم نیست. پنجرهٔ PowerShell باید باز بماند؛ با `Ctrl+C` سرور متوقف می‌شود. اگر قبلاً افزونه را نصب کرده‌اید، می‌توانید آن را حذف یا غیرفعال کنید؛ وب‌اپ به آن وابسته نیست.

در داشبورد ابتدا **خودآزمایی منابع** را بزنید و بعد `AAPL` را جست‌وجو کنید. پروندهٔ اولیه، بورس، CIK، صنعت و پیوند گزارش‌های SEC را نشان می‌دهد. قیمت Yahoo Finance بدون کلید دریافت می‌شود؛ **تأخیر دقیق ۱۶ دقیقه تضمین نمی‌شود**. زمان گزارش‌شده و سن قیمت نمایش داده می‌شوند؛ در صورت شکست دریافت، قیمت ساختگی جایگزین نمی‌شود.

اگر SEC درخواست را رد کرد یا پورت ۳۰۰۰ اشغال بود، تنظیمات اختیاری را بسازید:

```powershell
Copy-Item C:\arena_projects\US-Market-Hunter\.env.example C:\arena_projects\US-Market-Hunter\.env
notepad C:\arena_projects\US-Market-Hunter\.env
```

در فایل، در صورت نیاز `SEC_CONTACT_EMAIL` را برای معرفی درخواست‌های SEC و `PORT` را برای تغییر پورت تنظیم کنید؛ سپس سرور را بازراه‌اندازی کنید و همان پورت را در مرورگر باز کنید. فایل `.env` نه در Git ذخیره و نه از وب‌اپ سرو می‌شود. ایمیل تماس فقط همراه درخواست SEC فرستاده می‌شود؛ آن را در گفت‌وگو یا مخزن وارد نکنید.

## به‌روزرسانی

سرور قبلی را با `Ctrl+C` متوقف کنید و سپس:

```powershell
powershell -ExecutionPolicy Bypass -File C:\arena_projects\US-Market-Hunter\tools\update.ps1
powershell -ExecutionPolicy Bypass -File C:\arena_projects\US-Market-Hunter\tools\start.ps1
```

تب مرورگر را تازه کنید. دستور به‌روزرسانی آزمون‌های واحد و HTTP را نیز اجرا می‌کند.

## ضبط دادهٔ واقعی برای تحلیل بنیادی

```powershell
powershell -ExecutionPolicy Bypass -File C:\arena_projects\US-Market-Hunter\tools\record-fixtures.ps1
```

پاسخ‌های SEC برای AAPL، MSFT، JPM و XOM در `C:\arena_projects\US-Market-Hunter\.cache\recorded` ذخیره می‌شوند و خودکار به مخزن فرستاده نمی‌شوند. کارت بنیادی از دادهٔ دلاری US GAAP جدول‌های سالانه، فصلی و TTM، چند نسبت و پیوند هر عدد تا گزارش SEC را می‌سازد. IFRS، ارزش‌گذاری و تکنیکال هنوز در دامنهٔ این نسخه نیستند.

پس از ضبط، گزارش تطبیق را اجرا کنید:

```powershell
Set-Location C:\arena_projects\US-Market-Hunter
npm run audit:financials
```

گزارش تاریخ، برچسب، عدد و پیوند گزارش مبنا را چاپ می‌کند تا آن‌ها را با 10-K مقایسه کنید. اجرای اسکریپت به‌خودی‌خود برابر بودن با ارقام گزارش اصلی را تأیید نمی‌کند.

## آزمون توسعه

```powershell
Set-Location C:\arena_projects\US-Market-Hunter
npm test
npm ci
$env:CHROME_PATH = "$env:ProgramFiles\Google\Chrome\Application\chrome.exe"
npm run test:e2e
```

`CHROME_PATH` باید مسیر مرورگر نصب‌شده باشد. روی لینوکس بدون این متغیر از Chromium بسته‌بندی‌شده استفاده می‌شود (نیازمند کتابخانه‌های NSS/NSPR). آزمون مرورگر با API محلی واقعی و دادهٔ بالادست شبیه‌سازی‌شده اجرا می‌شود؛ اتصال زنده با خودآزمایی روی رایانهٔ کاربر بررسی می‌شود.
