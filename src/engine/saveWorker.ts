// Сжатие сохранения в фоновом потоке: на журнале из тысяч операций lz-string работает
// сотни миллисекунд, и в основном потоке это подвешивало бы анимацию дня.
import { compressToUTF16 } from 'lz-string';

self.onmessage = (e: MessageEvent<{ id: number; json: string }>) => {
  const data = compressToUTF16(e.data.json);
  (self as unknown as Worker).postMessage({ id: e.data.id, data });
};
