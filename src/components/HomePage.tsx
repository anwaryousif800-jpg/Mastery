import React from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  Award,
  BarChart3,
  BookOpen,
  LogIn,
  PlayCircle,
  ShieldCheck,
} from 'lucide-react';
import itqanEditorialHero from '../assets/images/itqan_editorial_hero_1798565481845.jpg';

interface HomePageProps {
  role: 'student' | 'teacher' | null;
}

const FEATURES = [
  {
    index: '01',
    title: 'اختبارات عادلة ومحمية',
    description:
      'بيئة اختبار هادئة وموثوقة تحفظ حق كل طالب مع ترتيب عشوائي للأسئلة والخيارات تلقائياً.',
    icon: ShieldCheck,
  },
  {
    index: '02',
    title: 'دروس شرح داخل المنصة',
    description:
      'شاهد شروحات معلمك مباشرة بجودة واضحة وخيار ملء الشاشة الأفقي دون الخروج من التطبيق.',
    icon: PlayCircle,
  },
  {
    index: '03',
    title: 'نتائج واضحة ومساعدة فورية',
    description:
      'تابع درجاتك ونسبة إنجازك أولاً بأول، واستعن بالمساعد الذكي لو واجهتك أي صعوبة في الدخول.',
    icon: BarChart3,
  },
] as const;

const STEPS = [
  {
    number: '01',
    title: 'سجّل دخولك',
    description: 'أدخل اسم المستخدم أو البريد الإلكتروني وكلمة المرور المضافة من معلمك.',
    icon: LogIn,
    accentClass: 'text-[#B8F25A]',
  },
  {
    number: '02',
    title: 'اختر اختبارك أو درسك',
    description: 'ابدأ الاختبار المتاح في موعده أو افتح فيديو الشرح مباشرة داخل المنصة.',
    icon: BookOpen,
    accentClass: 'text-white',
  },
  {
    number: '03',
    title: 'تابع نتيجتك وتقدّمك',
    description: 'اعرض درجاتك ومعدلك العام وسجل اختباراتك المكتملة في أي وقت.',
    icon: Award,
    accentClass: 'text-[#E85D3F]',
  },
] as const;

export function HomePage({ role }: HomePageProps) {
  const ctaPath = role === 'teacher' ? '/teacher' : '/student';
  const ctaLabel =
    role === 'teacher'
      ? 'الذهاب إلى لوحة التحكم'
      : role === 'student'
        ? 'الدخول إلى بوابة الطالب'
        : 'دخول الطالب الآن';

  function scrollToSteps(e: React.MouseEvent<HTMLAnchorElement>) {
    e.preventDefault();
    const target = document.getElementById('how-it-works');
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  return (
    <div className="space-y-16 sm:space-y-24 pb-8">
      {/* Open Editorial Hero — One dominant focal headline + bespoke sunlit photography */}
      <section className="grid lg:grid-cols-12 gap-10 lg:gap-14 items-center pt-4 sm:pt-8 lg:pt-12">
        <div className="lg:col-span-6 space-y-7 order-2 lg:order-1">
          <div className="space-y-4">
            <p className="text-sm font-bold text-[#E85D3F]">
              منصة إتقان التعليمية
            </p>
            <h1 className="text-[clamp(2.1rem,4.3vw,3.5rem)] font-extrabold leading-[1.2] tracking-tight text-[#141416] dark:text-[#F5F5F7] [text-wrap:balance]">
              اختباراتك ودروسك في مكان واحد، بوضوح وأمان.
            </h1>
            <p className="text-base sm:text-[17px] text-[#5B5B63] dark:text-[#A1A7B5] leading-[1.85] max-w-xl">
              سجّل دخولك للوصول المباشر إلى اختباراتك المجدولة ودروس الشرح المرئية، مع متابعة فورية لنتائجك على الهاتف أو المتصفح.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-5 pt-1">
            <Link
              to={ctaPath}
              className="group inline-flex items-center justify-center gap-2.5 min-h-[52px] px-8 py-3.5 rounded-full bg-[#141416] hover:bg-[#26262B] dark:bg-[#E85D3F] dark:hover:bg-[#d44c2f] text-white text-sm font-extrabold transition-all shadow-[0_14px_34px_rgba(20,20,22,0.16)] dark:shadow-[0_14px_34px_rgba(232,93,63,0.28)] whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E85D3F] focus-visible:ring-offset-2"
            >
              <span>{ctaLabel}</span>
              <ArrowLeft className="w-4 h-4 transition-transform group-hover:-translate-x-1" />
            </Link>
            <a
              href="#how-it-works"
              onClick={scrollToSteps}
              className="inline-flex items-center min-h-[44px] text-sm font-bold text-[#141416] dark:text-[#F5F5F7] hover:text-[#E85D3F] dark:hover:text-[#E85D3F] transition-colors underline decoration-black/20 dark:decoration-white/25 underline-offset-8 hover:decoration-[#E85D3F]"
            >
              كيف تبدأ؟
            </a>
          </div>

          <div className="pt-6 border-t border-black/[0.08] dark:border-white/[0.09] flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs font-semibold text-[#686870] dark:text-[#969CAE]">
            <span>متاح على الويب والأندرويد</span>
            <span aria-hidden="true">·</span>
            <span>حماية كاملة أثناء الاختبار</span>
            <span aria-hidden="true">·</span>
            <span>دعم ذكي فوري للدخول</span>
          </div>
        </div>

        <div className="lg:col-span-6 order-1 lg:order-2">
          <div className="relative aspect-[4/3] w-full rounded-[32px] overflow-hidden bg-[#EAE7E0] dark:bg-[#14161B] shadow-[0_24px_64px_rgba(20,20,22,0.12)] dark:shadow-[0_28px_72px_rgba(0,0,0,0.55)]">
            <img
              src={itqanEditorialHero}
              alt="مساحة دراسة هادئة ومنظمة لمنصة إتقان"
              className="w-full h-full object-cover object-center"
            />
          </div>
        </div>
      </section>

      {/* Borderless Editorial Trio — Clean Hairlines & Aligned Icons */}
      <section
        aria-label="مميزات المنصة"
        className="border-t border-black/[0.08] dark:border-white/[0.09] pt-12 sm:pt-16"
      >
        <div className="grid grid-cols-1 md:grid-cols-3 gap-10 lg:gap-12">
          {FEATURES.map((item) => {
            const Icon = item.icon;
            return (
              <article key={item.index} className="space-y-4">
                <div className="flex items-center justify-between">
                  <span className="w-11 h-11 rounded-full bg-[#ECEAE3] dark:bg-[#171A21] text-[#141416] dark:text-[#E85D3F] flex items-center justify-center shrink-0">
                    <Icon className="w-5 h-5 stroke-[1.9]" />
                  </span>
                  <span className="font-mono tabular-nums text-xs font-semibold text-[#7A7A83] dark:text-[#848B9B]">
                    {item.index}
                  </span>
                </div>
                <div className="space-y-2">
                  <h2 className="text-lg font-extrabold text-[#141416] dark:text-white tracking-tight">
                    {item.title}
                  </h2>
                  <p className="text-sm text-[#5B5B63] dark:text-[#9FA5B2] leading-[1.8]">
                    {item.description}
                  </p>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {/* Dark Obsidian How-It-Works Band — Echoing the Teacher Dashboard craft */}
      <section
        id="how-it-works"
        className="rounded-[32px] bg-[#111317] dark:bg-[#15181F] border border-white/[0.07] text-white p-7 sm:p-10 lg:p-12 shadow-[0_24px_60px_rgba(17,19,23,0.22)] dark:shadow-[0_24px_60px_rgba(0,0,0,0.45)]"
      >
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-6">
          <div className="space-y-2 max-w-xl">
            <p className="text-xs font-bold text-[#E85D3F]">خطوات بسيطة</p>
            <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white [text-wrap:balance]">
              ابدأ رحلتك في أقل من دقيقة
            </h2>
          </div>
          <Link
            to={ctaPath}
            className="group inline-flex items-center justify-center gap-2 min-h-[46px] px-6 py-2.5 rounded-full bg-[#E85D3F] hover:bg-[#d44c2f] text-white text-sm font-extrabold transition-colors whitespace-nowrap shrink-0 self-start sm:self-auto"
          >
            <span>{role === 'teacher' ? 'لوحة التحكم' : 'الانتقال لبوابة الطالب'}</span>
            <ArrowLeft className="w-4 h-4 transition-transform group-hover:-translate-x-1" />
          </Link>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-8 pt-8 mt-8 border-t border-white/[0.09]">
          {STEPS.map((step) => {
            const Icon = step.icon;
            return (
              <div key={step.number} className="space-y-4">
                <div className="flex items-center gap-3">
                  <span
                    className={`w-10 h-10 rounded-full bg-white/[0.08] flex items-center justify-center shrink-0 ${step.accentClass}`}
                  >
                    <Icon className="w-[18px] h-[18px] stroke-[2]" />
                  </span>
                  <span className="font-mono tabular-nums text-xs font-semibold text-[#8E96A6]">
                    {step.number}
                  </span>
                </div>
                <div className="space-y-1.5">
                  <h3 className="text-base font-extrabold text-white">{step.title}</h3>
                  <p className="text-sm text-[#9FA5B2] leading-[1.75]">{step.description}</p>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
