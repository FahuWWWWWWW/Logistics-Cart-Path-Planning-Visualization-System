import { useState, useCallback } from 'react';
import { parseTaskCode, ParsedTaskCode } from '../utils/taskCode';

export function useTaskCodeState() {
  const [taskCode, setTaskCode] = useState<string>(() => {
    try {
      const q = new URLSearchParams(window.location.search).get('qr')?.trim() ?? '';
      return q;
    } catch {
      return '';
    }
  });
  const [taskInfo, setTaskInfo] = useState<ParsedTaskCode | null>(() => {
    try {
      const q = new URLSearchParams(window.location.search).get('qr')?.trim() ?? '';
      return q ? parseTaskCode(q) : null;
    } catch {
      return null;
    }
  });
  const [qrBoardY, setQrBoardY] = useState<number>(24);

  const handleTaskCodeChange = useCallback((code: string) => {
    setTaskCode(code);
    const info = parseTaskCode(code);
    setTaskInfo(info);
    if (info && info.valid) {
      console.log('任务码解析成功：', info);
    } else if (info) {
      console.warn('任务码解析失败：', info.error);
    }
  }, []);

  const handleRandomQrPosition = useCallback(() => {
    const minY = 22;
    const maxY = 26;
    const randomY = Math.floor(Math.random() * (maxY - minY + 1)) + minY;
    setQrBoardY(randomY);
    console.log(`二维码板位置已随机生成：Y=${randomY}格（${randomY * 50}mm）`);
  }, []);

  const handleSetQrPosition = useCallback((y: number) => {
    if (y < 22 || y > 26) {
      console.warn(`二维码板Y坐标${y}超出合法范围（22-26格），已自动修正`);
      y = Math.max(22, Math.min(26, y));
    }
    setQrBoardY(y);
    console.log(`二维码板位置已设置：Y=${y}格（${y * 50}mm）`);
  }, []);

  return { taskCode, setTaskCode, taskInfo, qrBoardY, setQrBoardY, handleTaskCodeChange, handleRandomQrPosition, handleSetQrPosition };
}
