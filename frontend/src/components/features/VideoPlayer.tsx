"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import "plyr/dist/plyr.css";

// Plyr 인스턴스에서 우리가 실제로 쓰는 메서드만 노출하는 최소 인터페이스.
interface PlyrLike {
  currentTime: number;
  readonly duration: number;
  readonly playing: boolean;
  readonly seeking: boolean;
  play(): unknown;
  on(event: string, callback: () => void): void;
  destroy(): void;
}

export interface VideoPlayerTimeUpdate {
  currentTime: number;
  duration: number;
  isPlaying: boolean;
  isSeeking: boolean;
}

interface Props {
  src: string;
  // 이어보기 시작점 + max_watched_position 초기값 (서버 last_position_sec)
  initialTime?: number;
  onLoadedMetadata?: (duration: number) => void;
  onTimeUpdate?: (info: VideoPlayerTimeUpdate) => void;
  onEnded?: () => void;
  // 재생 주소(서명 URL)는 1시간 뒤 만료된다. 오래 멈춰 뒀다가 다시 틀면 영상 요청이
  // 거절돼 재생이 멈추던 문제(2026-11) — 오류가 나면 이 함수로 새 주소를 받아
  // 보던 위치부터 이어 재생한다.
  refreshSrc?: () => Promise<string>;
}

const SEEK_TOLERANCE_SEC = 0.5;
// 영상이 이만큼 지나도 안 열리거나(메타데이터 없음) 재생을 눌렀는데 안 움직이면
// 화면 위에 해결 방법 안내를 띄운다(2026-12, "검은 화면만 나와요" 문의).
const LOAD_TIMEOUT_MS = 15000;
const PLAY_STALL_MS = 12000;

function isInAppBrowser(): boolean {
  if (typeof navigator === "undefined") return false;
  return /KAKAOTALK|NAVER\(inapp|Instagram|FBAN|FBAV|Line\//i.test(navigator.userAgent);
}

function TroubleOverlay({ onClose }: { onClose: () => void }) {
  const inApp = isInAppBrowser();
  const [open, setOpen] = useState(false);
  return (
    <>
      {/* 폰에서는 영상 칸이 작아 안내 전체가 안 들어간다 — 칸 안엔 짧게, 자세한 건 팝업으로. */}
      <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/75 p-3">
        <div className="rounded-xl bg-white px-4 py-3 text-center shadow-xl">
          <p className="text-sm font-bold text-slate-900">영상이 재생되지 않나요?</p>
          <div className="mt-2 flex justify-center gap-2">
            <button
              type="button"
              onClick={() => setOpen(true)}
              className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-bold text-white"
            >
              해결 방법 보기
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-600"
            >
              닫기
            </button>
          </div>
        </div>
      </div>
      {open ? (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 p-4" onClick={() => setOpen(false)}>
          <div
            className="max-w-sm rounded-2xl bg-white p-5 text-left text-[13px] leading-relaxed text-slate-700 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <p className="mb-2 text-base font-bold text-slate-900">영상이 재생되지 않을 때</p>
            <ol className="list-decimal space-y-1.5 pl-4">
              {inApp ? (
                <li>
                  <b>카카오톡·네이버 앱 안에서 여셨어요.</b> 오른쪽 위 메뉴에서 「다른 브라우저로 열기」를 눌러
                  크롬이나 사파리로 열어 주세요.
                </li>
              ) : (
                <li>크롬이나 사파리 최신 버전으로 열어 주세요.</li>
              )}
              <li>회사·공용 와이파이는 영상이 막힐 수 있어요. 휴대폰 데이터 등 다른 인터넷으로 접속해 보세요.</li>
              <li>PC 보안 프로그램이 막는 경우도 있어요. 다른 기기로도 시도해 보세요.</li>
              <li>그래도 안 되면 마이페이지 1:1 문의에 화면을 캡처해 남겨 주세요.</li>
            </ol>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-50"
              >
                새로고침
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-bold text-white"
              >
                확인
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
// 새 주소로도 계속 실패하면(영상 자체 문제 등) 무한 반복하지 않도록 횟수 제한.
const MAX_SRC_REFRESH = 3;
const PLAYER_THEME: CSSProperties = {
  ["--plyr-color-main" as string]: "#1C3461",
};

/**
 * Plyr 플레이어를 React 컴포넌트로 격리.
 * - video 엘리먼트를 JS 로 직접 만들어 React DOM 트리 밖에서 관리
 * - 부모는 key={lectureId} 로 강제 remount → 강의 전환 시 깨끗한 lifecycle
 * - cleanup: Plyr.destroy() 후 video.remove() 순서, 둘 다 try/catch
 * - 시청한 구간만 seek 가능, 시청 완료 구간 오버레이(.plyr__progress 위)
 */
export default function VideoPlayer({
  src,
  initialTime,
  onLoadedMetadata,
  onTimeUpdate,
  onEnded,
  refreshSrc,
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [trouble, setTrouble] = useState(false);
  // 콜백을 ref 로 동기화 — Plyr 핸들러는 마운트 시 closure 를 잡으므로
  // 부모가 콜백 신규 생성해도 stale 안 되도록.
  const cbRef = useRef({ onLoadedMetadata, onTimeUpdate, onEnded, refreshSrc });
  useEffect(() => {
    cbRef.current = { onLoadedMetadata, onTimeUpdate, onEnded, refreshSrc };
  });

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const video = document.createElement("video");
    video.src = src;
    video.className = "h-full w-full";
    video.playsInline = true;
    container.appendChild(video);

    let player: PlyrLike | null = null;
    let cancelled = false;
    let isProgrammaticSeek = false;
    let overlay: HTMLDivElement | null = null;
    // max_watched_position — 서버 last_position_sec 로 초기화, 자연 재생으로 자동 증가.
    let maxWatched = initialTime ?? 0;
    // loadedmetadata 때 이동할 위치. 처음엔 이어보기 위치, 주소를 새로 받은 뒤엔 멈춘 위치.
    let resumeAt = initialTime ?? 0;
    let resumePlaying = false;
    // 이어보기 이동이 실제로 먹혔는지 확인용. 일부 모바일 브라우저(아이폰 사파리,
    // 네이버·카카오 인앱)는 재생 전 currentTime 지정을 무시해 처음부터 재생된다
    // (2026-12 고객 문의). 재생이 시작됐는데 위치가 그대로 0 근처면 한 번 더 옮긴다.
    let pendingResume = resumeAt > 0;
    let srcRefreshCount = 0;
    let refreshingSrc = false;
    // 사용자가 재생하려던 상태인지(play/pause 이벤트로 추적). 오류가 나는 순간의
    // paused 값은 브라우저마다 달라 믿을 수 없다.
    let wantsPlay = false;

    let loadTimer: ReturnType<typeof setTimeout> | null = setTimeout(() => {
      if (!cancelled) setTrouble(true);
    }, LOAD_TIMEOUT_MS);
    let stallTimer: ReturnType<typeof setTimeout> | null = null;
    function clearStall() {
      if (stallTimer) clearTimeout(stallTimer);
      stallTimer = null;
    }

    async function recoverFromError() {
      const refresh = cbRef.current.refreshSrc;
      if (!refresh || srcRefreshCount >= MAX_SRC_REFRESH) {
        if (!refreshingSrc && !cancelled) setTrouble(true);
        return;
      }
      if (refreshingSrc) return;
      refreshingSrc = true;
      srcRefreshCount += 1;
      resumeAt = video.currentTime || resumeAt;
      resumePlaying = wantsPlay;
      try {
        const next = await refresh();
        if (cancelled) return;
        video.src = next;
        video.load();
      } catch {
        /* 주소 재발급 실패 — 그대로 둔다(새로고침 안내는 브라우저 기본 오류 표시) */
      } finally {
        refreshingSrc = false;
      }
    }
    video.addEventListener("error", () => void recoverFromError());

    function updateOverlay() {
      if (!overlay || !player || !player.duration) return;
      const pct = Math.min(100, (maxWatched / player.duration) * 100);
      overlay.style.width = `${pct}%`;
    }

    import("plyr").then((mod) => {
      if (cancelled) return;
      const PlyrCtor = mod.default;
      const instance = new PlyrCtor(video, {
        speed: { selected: 1, options: [0.5, 1, 1.25, 1.5, 2] },
        controls: [
          "play",
          "progress",
          "current-time",
          "mute",
          "volume",
          "speed",
          "fullscreen",
        ],
      }) as unknown as PlyrLike;
      player = instance;

      // 시청 완료 구간 오버레이를 .plyr__progress 컨테이너 안에 삽입
      const wrapper = video.closest(".plyr");
      const progressEl = wrapper?.querySelector<HTMLElement>(".plyr__progress");
      if (progressEl) {
        const ov = document.createElement("div");
        ov.style.cssText = [
          "position:absolute",
          "left:0",
          "top:50%",
          "transform:translateY(-50%)",
          "height:var(--plyr-range-track-height,5px)",
          "width:0%",
          "background:rgba(28,52,97,0.4)",
          "border-radius:100px",
          "pointer-events:none",
          "z-index:1",
          "transition:width 0.1s linear",
        ].join(";");
        progressEl.appendChild(ov);
        overlay = ov;
      }

      instance.on("loadedmetadata", () => {
        if (loadTimer) clearTimeout(loadTimer);
        loadTimer = null;
        // 느린 인터넷이라 15초 뒤에야 열린 경우: 이미 띄운 안내는 거둔다.
        setTrouble(false);
        // 이어보기 위치로 seek (programmatic 플래그로 seek-block 회피)
        if (resumeAt > 0 && resumeAt < instance.duration) {
          isProgrammaticSeek = true;
          instance.currentTime = resumeAt;
        }
        if (resumePlaying) {
          resumePlaying = false;
          void Promise.resolve(instance.play()).catch(() => {});
        }
        if (Number.isFinite(instance.duration) && instance.duration > 0) {
          cbRef.current.onLoadedMetadata?.(instance.duration);
        }
        updateOverlay();
      });

      let lastTick = -1;
      instance.on("timeupdate", () => {
        const t = instance.currentTime;
        if (instance.playing && t !== lastTick) {
          clearStall();
          setTrouble(false);
        }
        lastTick = t;
        // 자연 재생일 때만 max 증가
        if (instance.playing && !instance.seeking && t > maxWatched) {
          maxWatched = t;
          updateOverlay();
        }
        cbRef.current.onTimeUpdate?.({
          currentTime: t,
          duration: instance.duration,
          isPlaying: instance.playing,
          isSeeking: instance.seeking,
        });
      });

      // play/pause 즉시 상위에 알림 — timeupdate 는 재생 중에만 계속 발생하므로
      // pause 직후에는 다음 tick이 없어 상위의 "재생 중" 상태가 stale 하게 남는다
      // (이탈 경고가 일시정지 후에도 계속 뜨는 원인이었음).
      instance.on("pause", () => {
        if (!refreshingSrc) {
          wantsPlay = false;
          clearStall();
        }
        cbRef.current.onTimeUpdate?.({
          currentTime: instance.currentTime,
          duration: instance.duration,
          isPlaying: false,
          isSeeking: instance.seeking,
        });
      });

      instance.on("playing", () => {
        if (!pendingResume) return;
        const target = resumeAt;
        if (target > 0 && instance.currentTime < target - 2 && target < instance.duration) {
          isProgrammaticSeek = true;
          instance.currentTime = target;
        }
        pendingResume = false;
      });

      instance.on("play", () => {
        wantsPlay = true;
        clearStall();
        stallTimer = setTimeout(() => {
          if (!cancelled && wantsPlay) setTrouble(true);
        }, PLAY_STALL_MS);
        cbRef.current.onTimeUpdate?.({
          currentTime: instance.currentTime,
          duration: instance.duration,
          isPlaying: true,
          isSeeking: instance.seeking,
        });
      });

      instance.on("seeking", () => {
        if (isProgrammaticSeek) {
          isProgrammaticSeek = false;
          return;
        }
        if (instance.currentTime > maxWatched + SEEK_TOLERANCE_SEC) {
          isProgrammaticSeek = true;
          instance.currentTime = maxWatched;
        }
      });

      instance.on("ended", () => {
        if (player) {
          maxWatched = player.duration;
          updateOverlay();
        }
        cbRef.current.onEnded?.();
      });
    });

    return () => {
      cancelled = true;
      if (loadTimer) clearTimeout(loadTimer);
      clearStall();
      // destroy 가 detached DOM 에서 실패해도 silent ignore.
      // video.remove() 도 마찬가지 — Plyr.destroy() 가 이미 정리한 경우가 있어 try/catch.
      try {
        player?.destroy();
      } catch {
        /* DOM 이미 정리됨 */
      }
      try {
        video.remove();
      } catch {
        /* 이미 제거됨 */
      }
      player = null;
      overlay = null;
    };
    // 마운트 시 1회. 강의 전환 시 부모가 key 로 remount 하므로 deps 비움.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="relative h-full w-full">
      <div ref={containerRef} className="h-full w-full" style={PLAYER_THEME} />
      {trouble ? <TroubleOverlay onClose={() => setTrouble(false)} /> : null}
    </div>
  );
}
