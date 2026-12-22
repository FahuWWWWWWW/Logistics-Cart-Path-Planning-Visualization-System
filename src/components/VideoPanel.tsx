import React, { useState, useRef, useEffect } from 'react';

interface VideoPanelProps {
  isVisible: boolean;
  onClose: () => void;
}

interface CameraDevice {
  deviceId: string;
  label: string;
}

const VideoPanel: React.FC<VideoPanelProps> = ({ isVisible, onClose }) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [isCameraOn, setIsCameraOn] = useState(false);
  const [error, setError] = useState('');
  const [cameras, setCameras] = useState<CameraDevice[]>([]);
  const [selectedCamera, setSelectedCamera] = useState('');
  const streamRef = useRef<MediaStream | null>(null);

  const stopCamera = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setIsCameraOn(false);
  };

  useEffect(() => {
    if (!isVisible) {
      stopCamera();
      return;
    }
    if (cameras.length === 0 && navigator.mediaDevices?.enumerateDevices) {
      navigator.mediaDevices
        .enumerateDevices()
        .then((devices) => {
          const list = devices
            .filter((d) => d.kind === 'videoinput')
            .map((d, i) => ({ deviceId: d.deviceId, label: d.label || `摄像头 ${i + 1}` }));
          setCameras(list);
          if (list.length > 0 && !selectedCamera) setSelectedCamera(list[0].deviceId);
        })
        .catch(() => {});
    }
  }, [isVisible, cameras.length, selectedCamera]);

  useEffect(() => () => stopCamera(), []);

  const startCamera = async () => {
    try {
      setError('');
      const stream = await navigator.mediaDevices.getUserMedia({
        video: selectedCamera
          ? { deviceId: { exact: selectedCamera }, width: { ideal: 640 }, height: { ideal: 480 } }
          : { width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
        setIsCameraOn(true);
      }
    } catch (err: any) {
      setError(`无法打开摄像头: ${err?.message ?? err}`);
      setIsCameraOn(false);
    }
  };

  const captureScreenshot = () => {
    if (!videoRef.current || !canvasRef.current) return;
    const c = canvasRef.current;
    c.width = videoRef.current.videoWidth;
    c.height = videoRef.current.videoHeight;
    c.getContext('2d')?.drawImage(videoRef.current, 0, 0);
    const a = document.createElement('a');
    a.download = `field_cam_${Date.now()}.png`;
    a.href = c.toDataURL('image/png');
    a.click();
  };

  if (!isVisible) return null;

  return (
    <div
      className="fixed bottom-4 right-4 z-40 wb-panel w-[420px] overflow-hidden flex flex-col"
      style={{ boxShadow: 'var(--shadow-lg)' }}
    >
      <div
        className="px-3 py-2 border-b flex items-center justify-between gap-2"
        style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-elevated)' }}
      >
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
            现场摄像头监视
          </span>
          {isCameraOn && <span className="wb-badge wb-badge-success text-[10px]">● 实时</span>}
        </div>
        <button
          onClick={() => {
            stopCamera();
            onClose();
          }}
          className="wb-btn text-[11px] py-0.5 px-2"
        >
          关闭
        </button>
      </div>

      {cameras.length > 1 && (
        <div className="px-3 py-1.5 border-b" style={{ borderColor: 'var(--border-subtle)' }}>
          <select
            value={selectedCamera}
            disabled={isCameraOn}
            onChange={(e) => setSelectedCamera(e.target.value)}
            className="wb-input text-xs"
          >
            {cameras.map((cam) => (
              <option key={cam.deviceId} value={cam.deviceId}>
                {cam.label}
              </option>
            ))}
          </select>
        </div>
      )}

      <div className="relative h-56 bg-black flex items-center justify-center">
        {error ? (
          <div className="text-xs px-4 text-center" style={{ color: 'var(--danger)' }}>
            {error}
          </div>
        ) : !isCameraOn ? (
          <div className="text-xs" style={{ color: '#94a3b8' }}>
            点击下方按钮打开本地或图传摄像头
          </div>
        ) : null}
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          className="w-full h-full object-contain"
          style={{ display: isCameraOn ? 'block' : 'none' }}
        />
        <canvas ref={canvasRef} className="hidden" />
      </div>

      <div className="p-2 border-t flex gap-2" style={{ borderColor: 'var(--border-subtle)' }}>
        {!isCameraOn ? (
          <button onClick={startCamera} className="wb-btn wb-btn-primary flex-1 text-xs">
            打开摄像头
          </button>
        ) : (
          <>
            <button onClick={stopCamera} className="wb-btn wb-btn-danger flex-1 text-xs">
              停止
            </button>
            <button onClick={captureScreenshot} className="wb-btn flex-1 text-xs">
              截图保存
            </button>
          </>
        )}
      </div>
    </div>
  );
};

export default VideoPanel;
