import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface Props {
  children: React.ReactNode;
}

interface State {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<Props, State> {
  declare props: Props;
  state: State = {
    hasError: false,
    errorMessage: '',
  };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, errorMessage: error.message || '' };
  }

  componentDidCatch(error: Error) {
    console.error('UI ErrorBoundary caught:', error?.message);
  }

  render() {
    if (this.state.hasError) {
      let friendlyText = 'حدث خطأ غير متوقع أثناء تشغيل التطبيق. يرجى إعادة المحاولة.';
      const msg = this.state.errorMessage || '';
      if (msg.includes('Missing or insufficient permissions') || msg.includes('صلاحية كافية')) {
        friendlyText =
          'عذراً، ليس لديك صلاحية كافية لتنفيذ هذه العملية. يرجى التأكد من تسجيل الدخول بالحساب الصحيح.';
      } else if (msg && !msg.startsWith('{') && !msg.includes('Error:') && !msg.includes('Firebase') && msg.length < 180) {
        friendlyText = msg;
      }

      return (
        <div className="min-h-screen ambient-canvas flex items-center justify-center p-6" dir="rtl">
          <div className="glass-panel rounded-3xl p-8 max-w-lg w-full text-center space-y-5">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-red-500/15 border border-red-500/30 flex items-center justify-center text-red-500">
              <AlertTriangle className="w-7 h-7" />
            </div>
            <h1 className="text-2xl font-bold">تعذر إكمال العملية</h1>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">{friendlyText}</p>
            <button
              onClick={() => window.location.reload()}
              className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-[#E85D3F] hover:bg-[#E85D3F] text-white font-semibold transition-colors"
            >
              <RefreshCw className="w-4 h-4" />
              إعادة تحميل الصفحة
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
