"use client";

// 1:1 문의 첨부 사진(2026-12). 사진은 작성자·관리자만 볼 수 있어 인증된 요청으로
// 받아 blob 주소로 띄운다. 고객 문의 화면과 관리자 답변 창이 같이 쓴다.
import { useEffect, useMemo, useRef, useState } from "react";
import { ImagePlus, X } from "lucide-react";
import { deletePostImage, fetchPostImageUrl, listPostImages } from "@/lib/api";

export const MAX_POST_IMAGES = 3;
const MAX_BYTES = 10 * 1024 * 1024;

function Lightbox({ src, onClose }: { src: string; onClose: () => void }) {
  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-4"
      onClick={onClose}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt="첨부 사진" className="max-h-full max-w-full rounded-lg object-contain" />
      <button
        type="button"
        onClick={onClose}
        className="absolute right-4 top-4 rounded-full bg-white/90 p-2 text-slate-800"
        aria-label="닫기"
      >
        <X className="h-5 w-5" />
      </button>
    </div>
  );
}

/** 이미 올라간 사진 목록. editable 이면 사진마다 지우기 버튼. */
export function PostImageGallery({
  postId,
  editable = false,
  onCountChange,
}: {
  postId: number;
  editable?: boolean;
  onCountChange?: (n: number) => void;
}) {
  const [items, setItems] = useState<{ id: number; url: string }[] | null>(null);
  const [zoom, setZoom] = useState<string | null>(null);
  const countRef = useRef(onCountChange);
  useEffect(() => {
    countRef.current = onCountChange;
  });

  useEffect(() => {
    let cancelled = false;
    const made: string[] = [];
    (async () => {
      try {
        const list = await listPostImages(postId);
        const loaded = await Promise.all(
          list.map(async (img) => {
            const url = await fetchPostImageUrl(postId, img.id);
            made.push(url);
            return { id: img.id, url };
          }),
        );
        if (!cancelled) {
          setItems(loaded);
          countRef.current?.(loaded.length);
        }
      } catch {
        if (!cancelled) setItems([]);
      }
    })();
    return () => {
      cancelled = true;
      made.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [postId]);

  async function remove(id: number) {
    await deletePostImage(postId, id);
    setItems((prev) => {
      const next = (prev ?? []).filter((x) => x.id !== id);
      countRef.current?.(next.length);
      return next;
    });
  }

  if (!items || items.length === 0) return null;
  return (
    <>
      <div className="flex flex-wrap gap-2">
        {items.map((img) => (
          <div key={img.id} className="relative">
            <button
              type="button"
              onClick={() => setZoom(img.url)}
              className="block overflow-hidden rounded-lg border border-slate-200"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={img.url} alt="첨부 사진" className="h-20 w-20 object-cover" />
            </button>
            {editable ? (
              <button
                type="button"
                onClick={() => void remove(img.id)}
                className="absolute -right-1.5 -top-1.5 rounded-full bg-slate-800 p-0.5 text-white"
                aria-label="사진 지우기"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </div>
        ))}
      </div>
      {zoom ? <Lightbox src={zoom} onClose={() => setZoom(null)} /> : null}
    </>
  );
}

/** 새로 올릴 사진 고르기(아직 업로드 전). */
export function PostImagePicker({
  files,
  onChange,
  max,
  onError,
}: {
  files: File[];
  onChange: (files: File[]) => void;
  max: number;
  onError: (msg: string) => void;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const previews = useMemo(() => files.map((f) => URL.createObjectURL(f)), [files]);
  useEffect(() => () => previews.forEach((u) => URL.revokeObjectURL(u)), [previews]);

  function pick(list: FileList | null) {
    if (!list) return;
    const picked = Array.from(list);
    const tooBig = picked.find((f) => f.size > MAX_BYTES);
    if (tooBig) {
      onError("사진 한 장은 10MB 이하로 올려 주세요.");
      return;
    }
    const next = [...files, ...picked].slice(0, max);
    if (files.length + picked.length > max) onError(`사진은 최대 ${MAX_POST_IMAGES}장까지 올릴 수 있어요.`);
    onChange(next);
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {previews.map((src, i) => (
        <div key={src} className="relative">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={src} alt="첨부할 사진" className="h-20 w-20 rounded-lg border border-slate-200 object-cover" />
          <button
            type="button"
            onClick={() => onChange(files.filter((_, j) => j !== i))}
            className="absolute -right-1.5 -top-1.5 rounded-full bg-slate-800 p-0.5 text-white"
            aria-label="사진 빼기"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
      {files.length < max ? (
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          className="flex h-20 w-20 flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-slate-300 text-[11px] font-semibold text-slate-500 hover:border-slate-400 hover:bg-slate-50"
        >
          <ImagePlus className="h-5 w-5" />
          사진 첨부
        </button>
      ) : null}
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          pick(e.target.files);
          e.target.value = "";
        }}
      />
    </div>
  );
}

