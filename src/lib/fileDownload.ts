import { isNativeMobileApp, saveNativeExportFile } from './capacitorBridge';

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('تعذر قراءة بيانات الملف قبل الحفظ.'));
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      if (!result) {
        reject(new Error('تعذر تحويل الملف للحفظ.'));
        return;
      }
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.readAsDataURL(blob);
  });
}

export async function saveExportedFile(params: {
  filename: string;
  mimeType: string;
  blob: Blob;
  openAfterSave?: boolean;
}): Promise<{ method: 'native' | 'web'; location: string; message: string }> {
  const safeName = params.filename.trim() || 'export_file';

  if (isNativeMobileApp()) {
    const base64Data = await blobToBase64(params.blob);
    const res = await saveNativeExportFile({
      filename: safeName,
      mimeType: params.mimeType,
      base64Data,
      openAfterSave: params.openAfterSave !== false,
    });
    return {
      method: 'native',
      location: res.location || safeName,
      message: `تم حفظ الملف في الهاتف (${res.location || safeName}).`,
    };
  }

  const url = URL.createObjectURL(params.blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = safeName;
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  // Keep object URL alive longer so mobile browsers finish reading the blob
  setTimeout(() => URL.revokeObjectURL(url), 15_000);

  return {
    method: 'web',
    location: safeName,
    message: `تم تحميل الملف بنجاح (${safeName}).`,
  };
}
