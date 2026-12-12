# Workflow Engine

## مدل کلی

هر Connection یک گراف جهت‌دار بدون چرخه از Nodeهاست. گراف در جدول‌های `graph_nodes`، `graph_edges` و `graph_links` به‌صورت **پیش‌نویس** نگه‌داری می‌شود. با «انتشار»، یک Snapshot تغییرناپذیر در `graph_versions` ذخیره می‌شود. Snapshot شامل Nodeها، Edgeها و Connectionهای لینک‌شده (با آخرین نسخه‌ی منتشرشده‌شان) است و با Hash محتوا شناسایی می‌شود.

اجراها فقط روی Snapshot انجام می‌شوند، نه روی پیش‌نویس. به‌جز اجرای آزمایشیِ «پیش‌نویس فعلی» که Snapshot موقت خودش را دارد.

## جریان داده

بین Nodeها یک Item (آبجکت JSON) جابه‌جا می‌شود. فیلدهای ریشه:

| فیلد | توضیح |
|---|---|
| title، body، excerpt | عنوان و متن |
| link، imageUrl، sourceName، publishedAt | اطلاعات خبر |
| media | آرایه‌ی `{ kind, url, method }` (حداکثر ۸ مورد) |
| vars | متغیرهای ساخته‌شده توسط Node متغیر (در مسیر پایین‌دست منتقل می‌شوند) |
| decision | خروجی Jev: `{ score, reason, pass }` |
| فیلد دلخواه | خروجی AI، HTTP و Transform در فیلد انتخابی نویسنده |

Nodeهای دارای چند ورودی فعال، ورودی‌ها را ادغام می‌کنند. برای کنترل صریح از Node «ترکیب» استفاده کن.

## زبان قالب

عبارت‌ها داخل `{{ }}` نوشته می‌شوند: `{{item.title | trim | truncate:120}}`.

دامنه‌ها: `item`، `input`، `vars`، `local` (متغیرهای اختصاصی مرحله)، `article`، `run`، و فقط در مرحله HTTP، `secrets`.

فیلترها: `upper`، `lower`، `trim`، `truncate`، `default`، `json`، `length`، `replace`، `first`، `join`.

عملگرهای شرط: `eq`، `neq`، `contains`، `not_contains`، `starts_with`، `ends_with`، `regex`، `gt`، `gte`، `lt`، `lte`، `empty`، `not_empty`، `in`.

## انواع Node

| نوع | مسئولیت | شاخه‌بندی |
|---|---|---|
| source | نقطه‌ی ورود؛ فقط خبرهای همان منبع را عبور می‌دهد | خیر |
| media | استخراج تصویر/ویدیو و مسیریابی Downloader یا ارسال مستقیم | خیر |
| ai_agent | بازنویسی یا تولید خروجی در فیلد دلخواه با پروفایل مدل | خیر |
| rule | شرط قطعی روی عنوان یا متن (و در صورت تعریف `conditions` چندشرطی با `and/or`) | pass / fail |
| jev | تصمیم‌گیری با AI؛ امتیاز ۰ تا ۱۰۰ و آستانه | pass / fail |
| transform | نگاشت فیلد با قالب و جایگزینی regex | خیر |
| merge | ترکیب خروجی چند شاخه | خیر |
| variable | تعریف متغیر مشترک در جریان | خیر |
| http | فراخوانی GET/POST به یک سرویس HTTPS عمومی | خیر |
| destination | تعیین مقصد تحویل و حالت `publish` یا `review` | خیر |

تنظیمات مشترک هر Node: `runtime.retries` (۰ تا ۵)، `runtime.timeoutSeconds` (۳ تا ۶۰؛ ۰ یعنی پیش‌فرض Node)، `runtime.onError` (`fail` یا `continue`) و `locals`.

## اجرا

- با ورود هر خبر جدید، اگر منبع آن در یک Connection فعالِ منتشرشده باشد، یک Run ساخته می‌شود. کلید یکتای `article:<id>` از اجرای تکراری جلوگیری می‌کند.
- Scheduler (`runNewsTick`) Runهای آماده را با Lease ۶۰ ثانیه‌ای برمی‌دارد. Run بدون Lease معتبر که وسط کار مانده باشد، در Tick بعدی بازیابی می‌شود.
- Nodeهای مستقل تا ۴ مورد هم‌زمان اجرا می‌شوند. Node فقط وقتی اجرا می‌شود که همه‌ی والدینش به نتیجه رسیده باشند و حداقل یک Edge فعال به آن برسد؛ وگرنه `skipped` می‌شود.
- هر مرحله Timeout و Retry با Backoff نمایی (۵، ۱۰، ۲۰… ثانیه تا ۳۰۰) دارد. خطاهای پیکربندی Retry نمی‌شوند. اگر بودجه‌ی زمانی Tick تمام شود، Run در `queued` یا `waiting` می‌ماند و Tick بعدی ادامه می‌دهد.
- وضعیت هر مرحله با ورودی، خروجی، تعداد تلاش، مدت و خطا در `graph_run_steps` ثبت می‌شود. مقدارهای محرمانه قبل از ذخیره از ورودی، خروجی و خطا پاک می‌شوند.
- Run قابل توقف، ادامه، لغو و تلاش مجدد است. Runهای زنده‌ی ناموفق با Backoff مسیر قبلی خبرها (`processing_failed`) دوباره تلاش می‌شوند.

## تحویل خروجی

- `review`: متن نهایی در خبر ذخیره می‌شود و به مسیر بازبینی تلگرام می‌رود. مقصدهای انتخاب‌شده در `article_workflow_targets` می‌مانند و بعد از تأیید همان‌ها استفاده می‌شوند.
- `publish`: اگر «انتشار خودکار» روشن و Kill Switch خاموش باشد، در `article_deliveries` صف می‌شود و سقف‌ها، پنجره‌ی زمانی، Retry و Bot انتخاب‌شده رعایت می‌شوند. در غیر این صورت به `review` تنزل پیدا می‌کند.
- اگر هیچ Destination به نتیجه نرسد (مثلاً همه‌ی شاخه‌ها رد شوند)، خبر `filtered` می‌شود.

## اعتبارسنجی

هنگام انتشار، بازگشت به نسخه و اجرای آزمایشی بررسی می‌شود: Node بدون ورودی، چرخه، Node غیرقابل دسترس، نبود منبع یا مقصد، شاخه‌ی ناقص، وابستگی فیلد (`requires/provides`)، ارجاع به منبع/مقصد/پروفایل نامعتبر، متغیر ناشناخته، استفاده‌ی نامجاز از `secrets` و قالب نامعتبر. خطا مانع انتشار است و هشدار فقط نمایش داده می‌شود.

## امنیت

- تمام جداول با `project_id` جدا شده‌اند و همه‌ی Queryها پروژه را فیلتر می‌کنند.
- مقدارهای محرمانه با `APP_ENCRYPTION_KEY` رمزنگاری می‌شوند و هرگز به کلاینت برنمی‌گردند. ثبت و حذف آن‌ها نیاز به `models.manage` دارد و استفاده‌شان فقط در Node HTTP مجاز است.
- فراخوانی HTTP از `safeHttp` می‌گذرد (فقط HTTPS عمومی، بدون IP خصوصی، با Pinning آدرس DNS).
- اجرای آزمایشی هیچ ارسال یا انتشاری انجام نمی‌دهد، درخواست‌های غیر GET را اجرا نمی‌کند و حالت Mock هیچ فراخوانی خارجی ندارد.

## API

`GET /api/projects/:id/workflow?view=status|versions|runs|run|variables|nodes`

`POST /api/projects/:id/workflow` با `action`: `validate`، `publish`، `unpublish`، `rollback`، `duplicate`، `test_run`، `run_cancel`، `run_pause`، `run_resume`، `run_retry`، `save_variable`، `delete_variable`.

## افزودن Node جدید

1. یک `NodeHandler` بنویس و با `registerNode` ثبت کن:

```ts
import { registerNode } from "@/lib/workflow/registry";

registerNode({
  kind: "sentiment",
  requires: ["body"],
  provides: ["sentiment"],
  defaultTimeoutSeconds: 8,
  validate: () => [],
  async execute(ctx) {
    return { output: { ...ctx.input, sentiment: "neutral" } };
  }
});
```

2. ماژول را بالای `executor.ts` import کن تا ثبت شود.
3. نوع را به `NodeKind` و `KIND_META` در `graph-types.ts` و به `EXTENDED_KINDS` و `sanitizeExtendedConfig` در `node-config.ts` اضافه کن.
4. اگر فرم تنظیمات لازم است، بخشی برای آن در `ComponentForm` بساز.

برای Handlerهای شاخه‌دار `branching: true` بگذار و `branch: "pass" | "fail"` برگردان. برای Provider جدید AI، Provider را در `ai.ts` اضافه کن؛ Nodeهای AI خودکار از آن استفاده می‌کنند.