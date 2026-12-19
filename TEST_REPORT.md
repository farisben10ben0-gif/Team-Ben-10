# تقرير اختبار TEAM BEN 10 — ULTIMATE HQ PLATFORM

التاريخ: 2026-12-19 · البيئة: Node v24.22.1 · الخادم والقاعدة مؤقتان أثناء الاختبار (لا بيانات اختبار في التسليم)

## الخلاصة الصادقة
لا أخطاء ولا ثغرات **معروفة** بعد الاختبارات المسرودة أدناه بتاريخ هذا التقرير.
هذا ليس ادعاء «صفر ثغرات» ولا «آمن 100%» ولا «خالٍ من الأخطاء مطلقاً» —
هو نتيجة فحوصات محددة بحدود موثقة في نهاية التقرير.

## 1) اختبارات API الوظيفية + الهجومية الأمنية — `npm test`
النتيجة: **88 ناجحاً، 0 فاشلاً**. السكربت يشغّل الخادم الحقيقي على منفذ مؤقت وقاعدة مؤقتة
مع `OWNER_SETUP_CODE` و`RANK_ADMIN_USERNAMES=l2b.l,alzhrani.702.2` ويضرب الـAPIs فعلياً.

### الفحص الأمني العميق (محاولات هجوم فعلية ونتائجها)
| المحاولة | النتيجة |
|---|---|
| تسجيل اسم مالك (`alzhrani.702.2`) بدون رمز OWNER_SETUP_CODE | مرفوض 403 |
| عضو عادي يفتح لوحة الإدارة / يغيّر رتبته / يوثّق نفسه عبر API | مرفوض 403 في الثلاث |
| مشرف يغيّر رتبة، يكتم مطوراً، أو يمنح توثيقاً | مرفوض 403 في الثلاث |
| مطور غير مالك يغيّر رتبته أو يرقّي عضواً | مرفوض 403 |
| فارس `alzhrani.702.2` وآدم `l2b.l` يضعان الرتب | نجح (هما فقط) |
| IDOR: تعديل/حذف منشور غيره، حذف تعليق غيره، تعديل رسالة شات غيره | مرفوض 403 |
| قراءة رسائل خاصة بين شخصين آخرين | لا تسريب — يرى الطرف الثالث محادثته هو فقط |
| XSS محفوظة في منشور/نبذة (`<script>` و`<img onerror>`) | تُحفظ وتُعرض كنص مهروب، لا تُنفّذ |
| حقن SQL في الدخول والبحث | دخول مرفوض 401، بحث آمن بلا تفريغ بيانات (استعلامات مهيأة فقط) |
| طلب معدِّل بلا CSRF token | مرفوض 403 |
| حساب pending يحاول الدخول | مرفوض 403 حتى الموافقة |
| حساب مكتوم ينشر/يراسل في الشات | مرفوض 403 |
| رفع صورة بنوع غير صالح أو حجم مفرط | مرفوض 400 |
| تجاوز حد محاولات الدخول | rate limit يرد 429 |
| تسريب حقول حساسة (password hash، بريد الآخرين، سبب التوثيق الداخلي) في APIs الأعضاء والنسخة الاحتياطية | لا تسريب — فُحص نص الردود فعلياً |
| جلسة بعد تسجيل الخروج / بعد إعادة تعيين كلمة المرور / جلسات أخرى بعد تغييرها | كلها ملغاة 401 |
| token إعادة تعيين يُستخدم مرتين | الثاني مرفوض 400 (أحادي الاستخدام، مهشّم، ينتهي بساعة) |
| طلب استعادة كلمة مرور | رد عام لا يكشف وجود البريد ولا أي token |
| Headers أمنية وكوكي الجلسة | CSP مع frame-ancestors 'none'، nosniff، X-Frame-Options DENY، كوكي HttpOnly+SameSite=Lax |
| إعدادات الخصوصية/الإشعارات شكلية؟ | فُحصت: إخفاء حالة الاتصال وإيقاف الإشعارات يعملان فعلياً في الخادم |

### الأنظمة الوظيفية المختبرة
تسجيل المؤسس والمالكين (نقاط في أسماء المستخدمين مقبولة، `..`/نقطة بادئة/خاتمة مرفوضة)،
موافقة/رفض التسجيل، دخول/خروج، تغيير واستعادة كلمة المرور، تعديل ملف وصورة، حذف حساب بتأكيد،
منشور بصورة وهاشتاق ومنشن، إعجاب/تعليق/رد/حفظ/مشاركة داخلية/تبويبات/بحث هاشتاق، منشور رسمي،
متابعة وإشعارات، شات عام (رد/تثبيت مشرف/بحث) ورسائل خاصة، بلاغ ومعالجته، توثيق وقائمة الموثقين،
إعلان رسمي وHQ وإحصائيات، نسخة احتياطية JSON، AI بالوضع المحلي مع حفظ السجل لكل عضو،
والإبلاغ الصادق عن الخدمات غير المتصلة (AI خارجي/بريد/توليد صور = غير متصلة افتراضياً).

### القائمة الكاملة لنتائج `npm test`
- PASS  health endpoint
- PASS  homepage served with TEAM BEN 10
- PASS  security headers CSP/nosniff/frame
- PASS  unauthenticated /api/me rejected
- PASS  owner username without OWNER_SETUP_CODE rejected 403
- PASS  فارس alzhrani.702.2 registers (dots in username) as bootstrap developer
- PASS  فارس canManageRanks=true
- PASS  session cookie httpOnly+SameSite=Lax
- PASS  آدم l2b.l registers as pending
- PASS  pending user cannot log in (403)
- PASS  developer approves آدم
- PASS  آدم logs in after approval
- PASS  آدم canManageRanks=true (owner, even as member)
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
- PASS  services honestly report AI/email/image not connected
- PASS  forgot password generic response (no token leak)
- PASS  developer issues reset link
- PASS  reset password with token
- PASS  old session invalid after reset 401
- PASS  reset token single-use
- PASS  login with new password
- PASS  change password
- PASS  other sessions invalidated after password change
- PASS  session invalid after logout 401
- PASS  delete account wrong confirm rejected
- PASS  delete account with confirm+password
- PASS  deleted account cannot log in
- PASS  login rate limiting triggers 429

## 2) فحص أحجام الأجهزة — `npm run test:devices`
الطريقة بصراحة: حاولت أولاً محاكاة viewport حقيقية بمتصفح Chromium headless
(جوال 390x844، تابلت 768x1024، كمبيوتر 1440x900) عبر CDP مع تسجيل دخول فعلي وتصفح HQ/المنشورات/الشات/الإدارة.
**المحاكاة لم تعمل في هذه البيئة**: ثنائي Chromium المتاح رفض الإقلاع المستقل
(`Hatch WebGL domain policy is required for browser startup`)، وتنزيل متصفح بديل لم يكتمل.
لذلك **لا أدّعي اختبار أجهزة فيزيائية ولا محاكاة متصفح ناجحة**.

البديل المنفذ فعلياً: فحص CSS/تخطيط برمجي (**17 ناجحاً، 0 فاشلاً**) يتحقق من:
viewport meta، وجود الشعار واستخدامه في الدخول/التنقل/HQ/favicon/التحميل، منع التمرير الأفقي،
جدول الإدارة يمرر داخل صندوقه، حدود فقاعات الشات، شبكات auto-fit تعيد التدفق،
نقطة كسر ≤820px (شريط سفلي للجوال/التابلت وإخفاء الشريط الجانبي، حشوة سفلية، ارتفاع شات متكيف)،
تخطيط سطح المكتب (شريط جانبي 250px)، وسلامة صياغة JavaScript المضمّنة.
السكربت نفسه يدعم محاكاة المتصفح الكاملة متى توفر Chrome قابل للإقلاع (CHROME_BIN) —
شغّله بعد النشر على جهازك للتحقق البصري، وجرّب الموقع على جوالك فعلياً قبل فتحه للأعضاء.

## 3) أخطاء وُجدت أثناء التطوير وأُصلحت ثم أُعيد الاختبار
1. سكربت فحص الأجهزة كان يخفي خطأ إقلاع المتصفح ويطبع «0 ناجح، 0 فاشل» — أُصلح ليصرّح بالخطأ وينفذ الفحص البرمجي البديل.
2. اختبار كوكي الجلسة كان يلتقط القيمة من طلب لاحق بلا كوكي — أُصلح الالتقاط، والفحص الآن على Set-Cookie الفعلي.
3. إعدادا الخصوصية (إظهار الاتصال) والإشعارات كانا يُحفظان دون إنفاذ — نُفّذا في الخادم وأُضيف اختبار لكل منهما.
4. ملفات JPG لم تكن في خريطة MIME — أُضيفت، وتُحقق أن الشعار يُقدَّم 200 بصيغة image/jpeg.

## 4) حدود الفحص وما لم يُختبر/لم يُنفذ
- لا اختبار على أجهزة فيزيائية، ولا محاكاة متصفح ناجحة في بيئة البناء (انظر القسم 2).
- AI الخارجي والبريد لم يُختبرا بمفاتيح حقيقية لأنهما غير مربوطين أصلاً — الكود موجود
  والتحقق الفعلي يحدث عند ربط فارس لمفاتيحه وأول استخدام ناجح.
- توليد/تحليل الصور بالـAI: غير متصل وغير منفذ. Push notifications: غير منفذة.
- اختبار الحمل/الأداء تحت ضغط كبير: لم يُنفذ؛ SQLite لخادم واحد ومجتمع صغير/متوسط.
- الترجمة الصينية/الإنجليزية للتنقل والعناوين الرئيسية، لا لكل نصوص الإدارة.
- CSP يستخدم unsafe-inline لسكربت الواجهة المضمّن (محتوى المستخدم مهروب دائماً) —
  تشديده بنقل السكربت لملف منفصل تحسين مستقبلي موثق في README.
