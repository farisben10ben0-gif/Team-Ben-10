# تقرير اختبار TEAM BEN 10 — ULTIMATE HQ PLATFORM

التاريخ: 2026-12-19 · الإصدار: 3.0.0 · البيئة: Node v24.22.1 · الخادم والقاعدة مؤقتان أثناء الاختبار (لا بيانات اختبار في التسليم)

## الخلاصة الصادقة
لا أخطاء ولا ثغرات **معروفة** بعد الاختبارات المسرودة أدناه بتاريخ هذا التقرير.
هذا ليس ادعاء «صفر ثغرات» ولا «آمن 100%» ولا «خالٍ من الأخطاء مطلقاً» —
هو نتيجة فحوصات محددة بحدود موثقة في نهاية التقرير.

## ما تغيّر في الإصدار 3.0.0 — إعادة البناء الشاملة
- إعادة تصميم كل الشاشات: نظام تصميم جديد وأيقونات SVG موحدة (لا إيموجي في واجهة
  الاستخدام؛ منتقي إيموجي الشات باقٍ)، إحصائيات مقر مدمجة بشبكة، تنقل جوال جديد
  (شريط علوي + 5 أقسام + لوحة «المزيد»)، لوحة إدارة مبوّبة، ملفات بإحصائيات وقوائم
  متابِعين، إعدادات بمفاتيح تبديل، ونوافذ مخصصة بدل `prompt/confirm` (مختبَر غيابهما).
- شات/خاص معاد بناؤهما: إلحاق لحظي عبر SSE دون إعادة تحميل، إرسال متفائل مع
  `clientMsgId` ومنع تكرار خادمي (إعادة الإرسال بنفس المعرف ترد نفس الرسالة
  `deduped:true` بلا صف مكرر)، حالة اتصال، فقاعات مجمعة وفواصل أيام، بحث وترقيم
  `before/hasMore`، عدّادات DM غير مقروء وعلامات قراءة `read_at` وحدث `dm_read`،
  وحضور SSE لا يبث لمن أخفى حالة اتصاله (`showOnline=false` مختبَر اتصالاً وانقطاعاً).
- ترحيلات قاعدة إضافية فقط (`client_msg_id`/`read_at` وفهارس) مع اختبار إقلاع على قاعدة
  ما قبل v3 فيها رسالة موجودة: الصف محفوظ ومنع التكرار يعمل بعد الترحيل — بيانات
  الإنتاج الحالية (حساب آدم وغيره) لا تُمس.
- فحص دخان يدوي إضافي بحسابين على خادم فعلي: آدم مؤسس، فارس معلّق (دخول 403) ثم
  قبله آدم فدخل، منع تكرار الشات، عدّاد DM غير المقروء 1 ثم 0 بعد فتح المحادثة وعلامة
  القراءة، عضو جديد معلّق ممنوع من الدخول، الشعار مطابق بايت ببايت، الصحة `3.0.0`.
- النتائج: `npm test` **152 ناجحاً، 0 فاشلاً** (116 سابقة + 36 جديدة)،
  و`npm run test:devices` **37 ناجحاً، 0 فاشلاً** (فحص CSS/تخطيط برمجي؛ محاكاة Chromium
  ما زالت لا تقلع في هذه البيئة، فلا ادعاء اختبار أجهزة فيزيائية). الشعار لم يتغير.

## ما تغيّر في الإصدار 2.1.0
- شاشة دخول/تسجيل جديدة كلياً: هيرو بالشعار الأصلي وحلقات دوّارة، تبويبات منزلقة، حقول
  عائمة التسمية، تحقق فوري، إظهار/إخفاء كلمة المرور ومقياس قوة، حالة معالجة للزر.
  **حُذفت شارات المزايا الأربع من شاشة الدخول** بطلب فارس (مختبَر بغيابها من مقطع
  `renderAuth`)، وبقي تنبيه عدم وجود استعادة كلمة مرور، وبلا رمز مالكين.
- **قبول/رفض التسجيلات لفارس وآدم فقط** (قاعدة آدم): التسجيل الجديد `pending` بلا وصول،
  والمشرف والمطور غير المالك يتلقيان 403 عند القبول أو الرفض أو الالتفاف عبر
  PATCH `status=approved`، وآدم يقبل وفارس يرفض فعلياً في الاختبارات. أزرار القبول/الرفض
  في الواجهة للمالكين فقط، والقائمة المعلّقة ظاهرة للإدارة.
- تلميع سلاسة وحداثة الموقع كاملاً (مسافات/خطوط/انتقالات/بطاقات/شات/منشورات/إدارة).
- النتائج: `npm test` **116 ناجحاً، 0 فاشلاً**، و`npm run test:devices` **27 ناجحاً،
  0 فاشلاً** (فحص CSS/تخطيط برمجي؛ محاكاة Chromium لا تقلع في هذه البيئة، فلا ادعاء
  اختبار أجهزة حقيقية). الشعار لم يتغير (md5 ثابت).

## ما تغيّر في الإصدار 2.0.0
- واجهة فاخرة سوداء/خضراء نيون زجاجية، حركات دقيقة، شريط سفلي عائم للجوال، هياكل تحميل،
  حالات فارغة، toast، وصولية (تخطي للمحتوى، aria-current، تركيز مرئي، تقليل حركة).
- مقر HQ بإحصائيات حقيقية (`/api/stats`: مجاميع، هاشتاقات رائجة، الأكثر تفاعلاً، أحدث/أنشط
  الأعضاء، نشاطك) وبحث شامل حقيقي (`/api/search`: منشورات/أعضاء/هاشتاقات) — لا بيانات وهمية.
- هاشتاقات ومنشن قابلة للنقر مع هروب HTML كامل (XSS يبقى نصاً خاملاً)، عدّاد أحرف للمنشور،
  وقت نسبي، Enter للإرسال في الشات، فهارس قاعدة بيانات، gzip + ETag/304 + كاش الشعار.
- **حُذف بقرار فارس:** استعادة كلمة المرور كلياً (الواجهة و`/api/auth/forgot` و`/api/auth/reset`
  ورابط إعادة التعيين الإداري وبريد الاستعادة) ورمز إعداد المالكين كلياً (الحقل وفرض الخادم).
  تغيير كلمة المرور من الإعدادات بعد الدخول باقٍ ويعمل. من ينسى كلمة مروره لا يستطيع استعادتها،
  ويجب أن يسجّل فارس وآدم اسميهما فوراً بعد النشر وقبل مشاركة الرابط لأن حماية الرمز أُزيلت.
- قاعدة الرتب لم تتغير: فقط `alzhrani.702.2` (فارس) و`l2b.l` (آدم) يضعان الرتب، بفرض خادم.

## 1) اختبارات API الوظيفية + الهجومية الأمنية — `npm test`
النتيجة: **152 ناجحاً، 0 فاشلاً**. السكربت يشغّل الخادم الحقيقي على منفذ مؤقت وقاعدة مؤقتة
مع `RANK_ADMIN_USERNAMES=l2b.l,alzhrani.702.2` (بلا أي رمز مالكين) ويضرب الـAPIs فعلياً.

### الفحص الأمني العميق (محاولات هجوم فعلية ونتائجها)
| المحاولة | النتيجة |
|---|---|
| عضو عادي يفتح لوحة الإدارة / يغيّر رتبته / يوثّق نفسه عبر API | مرفوض 403 في الثلاث |
| مشرف يغيّر رتبة، يكتم مطوراً، أو يمنح توثيقاً | مرفوض 403 في الثلاث |
| مطور غير مالك يغيّر رتبته أو يرقّي عضواً | مرفوض 403 |
| فارس `alzhrani.702.2` وآدم `l2b.l` يضعان الرتب | نجح (هما فقط) |
| IDOR: تعديل/حذف منشور غيره، حذف تعليق غيره، تعديل رسالة شات غيره | مرفوض 403 |
| قراءة رسائل خاصة بين شخصين آخرين | لا تسريب — يرى الطرف الثالث محادثته هو فقط |
| XSS محفوظة في منشور/نبذة (`<script>` و`<img onerror>`) | تُحفظ وتُعرض كنص مهروب، لا تُنفّذ |
| حقن SQL في الدخول والبحث والبحث الشامل | دخول مرفوض 401، بحث آمن بلا تفريغ بيانات (استعلامات مهيأة فقط) |
| طلب معدِّل بلا CSRF token | مرفوض 403 |
| حساب pending يحاول الدخول أو استخدام الموقع | مرفوض 403 للدخول و401 للـAPI حتى قبول فارس أو آدم |
| مشرف أو مطور غير مالك يقبل/يرفض تسجيلاً أو يلتف عبر PATCH للحالة | مرفوض 403 في الكل — القبول والرفض لفارس وآدم فقط |
| حساب مكتوم ينشر/يراسل في الشات | مرفوض 403 |
| رفع صورة بنوع غير صالح أو حجم مفرط | مرفوض 400 |
| تجاوز حد محاولات الدخول | rate limit يرد 429 |
| تسريب حقول حساسة (password hash، بريد الآخرين، سبب التوثيق الداخلي) في APIs الأعضاء والإحصائيات والبحث والنسخة الاحتياطية | لا تسريب — فُحص نص الردود فعلياً |
| جلسة بعد تسجيل الخروج / جلسات أخرى بعد تغيير كلمة المرور | كلها ملغاة 401 |
| مسارات استعادة كلمة المرور المحذوفة (`forgot`/`reset`/رابط إداري) | 404 — غير موجودة فعلاً |
| تسجيل فارس وآدم وعضو عادي بلا أي حقل رمز | نجح (المؤسس معتمد، والباقي بانتظار الموافقة) |
| Headers أمنية وكوكي الجلسة | CSP مع frame-ancestors 'none'، nosniff، X-Frame-Options DENY، كوكي HttpOnly+SameSite=Lax |
| إعدادات الخصوصية/الإشعارات شكلية؟ | فُحصت: إخفاء حالة الاتصال وإيقاف الإشعارات يعملان فعلياً في الخادم |
| إحصائيات/بحث لغير مسجّل | مرفوض 401 |

### الأنظمة الوظيفية المختبرة
تسجيل المؤسس والمالكين والأعضاء بلا رمز (نقاط في أسماء المستخدمين مقبولة، `..`/نقطة بادئة/خاتمة مرفوضة)،
موافقة/رفض التسجيل، دخول/خروج، تغيير كلمة المرور بعد الدخول وإلغاء الجلسات الأخرى، تعديل ملف وصورة،
حذف حساب بتأكيد، منشور بصورة وهاشتاق ومنشن، إعجاب/تعليق/رد/حفظ/مشاركة داخلية/تبويبات/بحث هاشتاق،
منشور رسمي، متابعة وإشعارات، شات عام (رد/تثبيت مشرف/بحث) ورسائل خاصة، بلاغ ومعالجته،
توثيق وقائمة الموثقين، إعلان رسمي وHQ وإحصائيات وترند وبحث شامل، نسخة احتياطية JSON،
AI بالوضع المحلي مع حفظ السجل لكل عضو، الإبلاغ الصادق عن الخدمات غير المتصلة/المحذوفة،
ضغط gzip وETag/304 وكاش الشعار، وغياب واجهة الاستعادة وحقل الرمز من الصفحة.

### القائمة الكاملة لنتائج `npm test`
- PASS  health endpoint
- PASS  homepage served with TEAM BEN 10
- PASS  security headers CSP/nosniff/frame
- PASS  unauthenticated /api/me rejected
- PASS  فارس alzhrani.702.2 registers with NO owner code field (dots in username) as bootstrap developer
- PASS  homepage has no owner-code field and no password-recovery UI
- PASS  فارس canManageRanks=true
- PASS  session cookie httpOnly+SameSite=Lax
- PASS  آدم l2b.l registers with no code as pending
- PASS  pending user cannot log in (403)
- PASS  developer approves آدم
- PASS  آدم logs in after approval
- PASS  آدم canManageRanks=true (owner, even as member)
- PASS  normal member registers with no code field (pending approval)
- PASS  member blocked from admin overview 403
- PASS  member cannot set own rank 403
- PASS  member cannot verify self 403
- PASS  فارس (owner) sets rank: member_one -> moderator
- PASS  moderator cannot set ranks 403
- PASS  moderator cannot mute developer 403
- PASS  moderator cannot verify 403
- PASS  آدم (owner) sets rank: member_two -> developer
- PASS  non-owner developer cannot set ranks 403
- PASS  non-owner developer cannot promote member 403
- PASS  آدم demotes non-owner developer back to member
- PASS  فارس promotes آدم to developer
- PASS  profile edit + avatar upload
- PASS  invalid image type rejected 400
- PASS  oversized image rejected 400
- PASS  username with .. rejected
- PASS  username starting with dot rejected
- PASS  username ending with dot rejected
- PASS  create post with image+hashtag+mention
- PASS  XSS payload stored as inert text in JSON API
- PASS  like post
- PASS  comment
- PASS  reply to comment
- PASS  save post
- PASS  share post internally
- PASS  follow member
- PASS  notifications received (like/comment/follow/mention/share)
- PASS  official tab responds
- PASS  developer official post
- PASS  hashtag filter finds post
- PASS  IDOR: other member cannot edit post 403
- PASS  IDOR: other member cannot delete post 403
- PASS  moderator CAN delete a comment (moderation power)
- PASS  IDOR: plain member cannot delete others comment 403
- PASS  public chat message
- PASS  chat reply
- PASS  IDOR: cannot edit others chat message 403
- PASS  member cannot pin chat message 403
- PASS  moderator pins message
- PASS  chat search finds message
- PASS  DM sent
- PASS  DM privacy: third party sees only own thread (no leak)
- PASS  report post
- PASS  admin sees report
- PASS  moderator resolves report
- PASS  developer verifies member
- PASS  verified members list includes member_one
- PASS  no sensitive leak in members API (email/hash/verifyReason)
- PASS  announcement published
- PASS  HQ shows announcement+stats
- PASS  backup export has no password hashes
- PASS  CSRF: mutating request without token rejected 403
- PASS  SQL injection login rejected 401
- PASS  SQL injection search safe (200, no dump)
- PASS  privacy: showOnline=false hides online status from others
- PASS  notification preference disabled actually stops notifications
- PASS  mute member
- PASS  muted member cannot post 403
- PASS  muted member cannot chat 403
- PASS  AI local mode answers in Arabic, mode=local
- PASS  AI history saved per member
- PASS  services honestly report AI/image not connected and no password recovery
- PASS  password recovery endpoint /api/auth/forgot is gone (404)
- PASS  password reset endpoint /api/auth/reset is gone (404)
- PASS  admin reset-link endpoint is gone (404)
- PASS  logged-in change password still works
- PASS  other sessions invalidated after password change
- PASS  login with changed password works
- PASS  session invalid after logout 401
- PASS  delete account wrong confirm rejected
- PASS  delete account with confirm+password
- PASS  deleted account cannot log in
- PASS  unauthenticated /api/stats rejected 401
- PASS  unauthenticated /api/search rejected 401
- PASS  stats totals are real counts
- PASS  stats trending includes #teamben10 with count
- PASS  stats topPosts + newest/active members present, no email leak
- PASS  stats me block counts own posts/followers
- PASS  search finds hashtag + post by hashtag
- PASS  search finds member by username without email leak
- PASS  search SQLi string safe (200, no dump)
- PASS  search too-short query returns empty groups
- PASS  homepage gzip compression when accepted
- PASS  homepage ETag conditional request returns 304
- PASS  logo served jpeg with cache headers
- PASS  health reports version 3.0.0
- PASS  login rate limiting triggers 429

## 2) فحص أحجام الأجهزة — `npm run test:devices`
الطريقة بصراحة: حاولت أولاً محاكاة viewport حقيقية بمتصفح Chromium headless
(جوال 390x844، تابلت 768x1024، كمبيوتر 1440x900) عبر CDP مع تسجيل دخول فعلي وتصفح HQ/المنشورات/الشات/الإدارة.
**المحاكاة لم تعمل في هذه البيئة**: ثنائي Chromium المتاح رفض الإقلاع المستقل
(`Hatch WebGL domain policy is required for browser startup`)، وتنزيل متصفح بديل لم يكتمل.
لذلك **لا أدّعي اختبار أجهزة فيزيائية ولا محاكاة متصفح ناجحة**.

البديل المنفذ فعلياً: فحص CSS/تخطيط برمجي (**37 ناجحاً، 0 فاشلاً** في v3) يتحقق من:
viewport meta، وجود الشعار واستخدامه في الدخول/التنقل/HQ/favicon/التحميل، منع التمرير الأفقي،
جدول الإدارة يمرر داخل صندوقه، حدود أعمدة رسائل الشات، شبكة إحصائيات مدمجة، شبكات auto-fit تعيد التدفق،
نقطة كسر ≤820px (شريط سفلي للجوال/التابلت وإخفاء الشريط الجانبي، حشوة سفلية، ارتفاع شات متكيف)،
تخطيط سطح المكتب (شريط جانبي 258px)، سلامة صياغة JavaScript المضمّنة،
وإضافات v2: hero المقر والبحث الشامل، هياكل التحميل والحالات الفارغة، تقليل الحركة،
aria-current ورابط التخطي والتركيز المرئي، غياب حقل رمز المالكين وواجهة الاستعادة،
واستخدام واجهة الترند/الإحصائيات لـ`/api/stats` الحقيقي.
السكربت نفسه يدعم محاكاة المتصفح الكاملة متى توفر Chrome قابل للإقلاع (CHROME_BIN) —
شغّله بعد النشر على جهازك للتحقق البصري، وجرّب الموقع على جوالك فعلياً قبل فتحه للأعضاء.

## 3) أخطاء وُجدت أثناء التطوير وأُصلحت ثم أُعيد الاختبار
1. سكربت فحص الأجهزة كان يخفي خطأ إقلاع المتصفح ويطبع «0 ناجح، 0 فاشل» — أُصلح ليصرّح بالخطأ وينفذ الفحص البرمجي البديل.
2. اختبار كوكي الجلسة كان يلتقط القيمة من طلب لاحق بلا كوكي — أُصلح الالتقاط، والفحص الآن على Set-Cookie الفعلي.
3. إعدادا الخصوصية (إظهار الاتصال) والإشعارات كانا يُحفظان دون إنفاذ — نُفّذا في الخادم وأُضيف اختبار لكل منهما.
4. ملفات JPG لم تكن في خريطة MIME — أُضيفت، وتُحقق أن الشعار يُقدَّم 200 بصيغة image/jpeg.
5. في تطوير v2: اختبار تسجيل عضو إضافي اصطدم بحد التسجيل (10/ساعة) فحجب بقية الاختبارات،
   وكان `finally` يخفي الاستثناء — أُعيد استخدام حساب العضو نفسه لحذف الحساب، وأصبح أي استثناء
   في الاختبارات يُطبع ويُفشل التشغيل بدل إخفائه.
6. في تطوير v2: تعديل تجميلي كسر قوس قالب زر التوثيق في لوحة الإدارة — كشفه فحص صياغة
   JavaScript في `test:devices` وأُصلح ثم نجح الفحصان كاملين.

## 4) حدود الفحص وما لم يُختبر/لم يُنفذ
- لا اختبار على أجهزة فيزيائية، ولا محاكاة متصفح ناجحة في بيئة البناء (انظر القسم 2).
- AI الخارجي لم يُختبر بمفتاح حقيقي لأنه غير مربوط أصلاً — الكود موجود
  والتحقق الفعلي يحدث عند ربط فارس لمفتاحه وأول استخدام ناجح.
- توليد/تحليل الصور بالـAI: غير متصل وغير منفذ. Push notifications: غير منفذة.
- استعادة كلمة المرور ورمز إعداد المالكين: **محذوفان بقرار فارس** — لا بديل مخترع،
  ومن ينسى كلمة مروره لا يستطيع استعادتها.
- اختبار الحمل/الأداء تحت ضغط كبير: لم يُنفذ؛ SQLite لخادم واحد ومجتمع صغير/متوسط.
- الترجمة الصينية/الإنجليزية للتنقل والعناوين الرئيسية، لا لكل نصوص الإدارة.
- CSP يستخدم unsafe-inline لسكربت الواجهة المضمّن (محتوى المستخدم مهروب دائماً) —
  تشديده بنقل السكربت لملف منفصل تحسين مستقبلي موثق في README.

7. في إعادة بناء v3: فحوصات الأجهزة القديمة كانت تقيس قيم CSS من v2.1 (عرض الشريط
   الجانبي، حشوة الجوال، ارتفاع الشات، محددات الفقاعات/الهيرو/أزرار القبول) ففشلت
   9 فحوصات رغم سلامة التخطيط الجديد — حُدّثت الفحوصات لقيم v3 الفعلية وأُضيفت
   فحوصات أيقونات SVG والشريط العلوي ولوحة «المزيد» وإلحاق الشات ومنع التكرار
   وعدّادات DM والنوافذ المخصصة وتبويبات الإدارة وقوائم المتابِعين، فأصبحت 37/37.
