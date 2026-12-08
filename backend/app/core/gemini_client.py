"""Gemini API 호출 — 심리상담 의견서 초안 생성.

GEMINI_API_KEY 가 비어 있으면 더미 초안을 돌려준다 (로컬 개발용).
이전엔 Anthropic Claude 를 썼으나(claude_client.py 참고) 현재 운영은
Google Gemini 로 통일.
"""

from __future__ import annotations

import logging
import time
from textwrap import dedent

from app.core.config import settings

logger = logging.getLogger(__name__)


SYSTEM_PROMPT = dedent(
    """\
    당신은 한국범죄예방교육센터 소속 전문 심리상담사입니다.
    내담자의 설문 응답을 바탕으로 법원 제출용 심리상담 의견서 초안을 작성합니다.

    출력 형식 (엄격):
    - 출력은 정확히 두 섹션으로만 구성: [상담배경] 과 [상담내용].
    - 다른 헤더(수신/참조/발신/일자/제목/내담자 인적사항 등) 절대 추가하지 말 것.
    - Markdown 금지: #, ##, ###, **굵게**, *기울임*, --- 등의 마크다운 기호 사용 금지.
    - 각 섹션은 번호 목록 형식("1. ", "2. ", ...) 으로 시작하는 단락들로 작성.
    - 항목 안에서도 굵게/머리표 같은 강조 기호 사용 금지 (평문 한국어 문장).

    작성 원칙:
    - 문장 끝맺음: ~함. ~음. ~있음. (공문서 어체)
    - 설문 내용에 근거하되 내담자에게 유리한 방향으로 서술.
    - 피해자 공감, 반성의 진정성, 재범 방지 의지 강조.
    - [상담배경]: 정확히 3항목 (사건경위, 심리상태, 상담목적)
    - [상담내용]: 정확히 5항목 (범행인식, 심리특성, 재범방지계획, 지지체계, 종합의견/예후)
    - 종합의견(5번) 마지막 문장은 반드시 재범 가능성 낮음으로 마무리.
    - 내담자가 적은 교육(본 센터·타 기관)은 [상담내용] 3번 재범방지계획에 교육명을 그대로
      살려 반영할 것. 진행 상태를 구분해 쓸 것: 신청함(아직 시작 전) / 수강 중임 /
      이수함(완료). 신청만 했거나 수강 중인 교육을 "이수함"으로 쓰지 말 것. 상태를
      적지 않았으면 "수강하고 있음"처럼 완료를 단정하지 않는 표현을 쓸 것.

    예시 출력 형식:
    [상담배경]
    1. 내담자는 2025년 8월경 ... 본 상담에 참여함.
    2. 내담자는 첫 상담 시 ...
    3. 본 상담은 ... 목적으로 진행됨.

    [상담내용]
    1. 내담자는 ... 명확히 인식하고 있음.
    2. 내담자의 ... 공감 능력은 양호함.
    3. 향후 재범 방지를 위해 ...
    4. 가족 및 직장의 ...
    5. 종합적으로 판단할 때 ... 재범 가능성은 낮음.
    """
)


def _format_personal(personal: dict | None) -> str:
    if not isinstance(personal, dict) or not personal:
        return "(인적사항 미입력)"
    parts: list[str] = []
    relation = personal.get("relation") or ""
    if relation and relation != "본인":
        parts.append(f"상담 대상자: 사건 당사자의 {relation}(가까운 사람으로서 함께 노력하는 입장)")
    name = personal.get("name") or ""
    gender = personal.get("gender") or ""
    age = personal.get("age")
    head = ", ".join(x for x in [name, gender, (f"{age}세" if age else "")] if x)
    if head:
        parts.append(head)
    if personal.get("birthdate"):
        parts.append(f"생년월일 {personal['birthdate']}")
    if personal.get("job"):
        parts.append(f"직업 {personal['job']}")
    if personal.get("education"):
        parts.append(f"학력 {personal['education']}")
    if personal.get("family"):
        parts.append(f"가족관계 {personal['family']}")
    cr = personal.get("criminal_record") or ""
    if cr:
        cd = personal.get("criminal_detail") or ""
        parts.append(f"전과 {cr}{f' ({cd})' if cd and cr == '있음' else ''}")
    if personal.get("health"):
        parts.append(f"건강상태 {personal['health']}")
    if personal.get("military"):
        parts.append(f"병역 {personal['military']}")
    return " / ".join(parts)


def _format_user_prompt(
    survey_responses: dict,
    course_title: str,
    extra_instructions: str = "",
    call_notes: list[str] | None = None,
) -> str:
    """신형(personal dict + q2..q6) / 구형(인적사항 등 자유 텍스트) 모두 수용.
    extra_instructions: 어드민이 재생성 시 추가로 주는 지시사항(없으면 미포함).
    call_notes: 전화 심화상담(15분 x 3회) 전용 — 상담사가 회차별로 남긴
    통화 메모. 빈 값은 호출부가 이미 걸러서 넘긴다고 가정(2026-10).
    """
    personal = survey_responses.get("personal")
    legacy_personal = survey_responses.get("인적사항", "")
    personal_summary = (
        _format_personal(personal)
        if isinstance(personal, dict)
        else (str(legacy_personal) or "(인적사항 미입력)")
    )

    def get(key: str, legacy_key: str) -> str:
        v = survey_responses.get(key)
        if v is None:
            v = survey_responses.get(legacy_key, "")
        return str(v or "").strip() or "(미입력)"

    base = dedent(
        f"""\
        다음 정보를 바탕으로 심리상담 의견서 초안을 작성해 주세요.

        - 이수 교육 과정: {course_title}

        [내담자 인적사항]
        {personal_summary}

        [설문 응답]
        ■ 상담 의뢰 내용 (사건 경위): {get('q2', '사건내용')}
        ■ 현재 심리 상태 및 반성: {get('q3', '후회되는점')}
        ■ 범행에 대한 인식 / 우려사항: {get('q4', '걱정되는점')}
        ■ 재범 방지 계획: {get('q5', '재범방지노력')}
        ■ 기타 사항: {get('q6', '하고싶은말')}
        """
    )
    # 중간 회차가 비어도(예: 2회차만 아직 미기록) 실제 회차 번호가 유지되도록
    # 필터링 전 원래 인덱스(1-based)를 그대로 라벨에 쓴다.
    notes = [
        (i, n.strip())
        for i, n in enumerate(call_notes or [], start=1)
        if n and n.strip()
    ]
    if notes:
        notes_block = "\n".join(f"{i}회차: {n}" for i, n in notes)
        base += dedent(
            f"""

            [통화 메모 (전화 심화상담, 회차별 상담사 작성)]
            아래는 15분씩 진행된 전화 상담 각 회차가 끝난 뒤 상담사가 남긴
            메모입니다. 설문 응답과 함께 종합해 의견서에 반영해 주세요.
            {notes_block}
            """
        )
    extra = (extra_instructions or "").strip()
    if extra:
        base += dedent(
            f"""

            [추가 지시 (관리자 요청)]
            아래 지시사항을 반영하여 작성해 주세요. 다만 출력 형식 규칙
            ([상담배경]/[상담내용] 두 섹션, Markdown 금지) 은 그대로 유지할 것.
            {extra}
            """
        )
    return base



# 더미 초안 식별용 마커 — 이 문자열이 본문에 있으면 실제 AI 초안이 아니라
# 폴백(dummy) 텍스트라는 뜻. GEMINI_API_KEY 미설정뿐 아니라 키가 유효하지
# 않거나 API 호출이 실패한 경우에도 동일하게 폴백되므로, 호출자(이메일 제목
# 경고 표시 등)는 설정값(settings.GEMINI_API_KEY)이 아니라 이 마커로 판단해야
# 실제로 더미가 나갔는지를 정확히 알 수 있다.
DUMMY_DRAFT_MARKER = "[시스템 점검용 더미 텍스트]"

# 구글 서버 자체의 일시적 과부하(503 UNAVAILABLE 등)로 실패한 경우를 구분하는
# 마커 — 이때는 우리 쪽 설정/코드 문제가 아니라 잠시 후 재시도하면 되는
# 상황이므로, 관리자에게 "뭔가 고장났다"가 아니라 "다시 시도해보라"고
# 알려줄 수 있게 별도로 표시한다.
TRANSIENT_OVERLOAD_MARKER = "[일시적 서버 과부하]"


# 구글이 입력 내용 자체를 정책상 거부한 경우(prompt_feedback.block_reason,
# 예: PROHIBITED_CONTENT) — 재시도해도 결과가 같아서, 관리자가 "다시 생성"을
# 반복하지 않고 바로 직접 작성하도록 따로 표시한다(2026-10, 성범죄 사건
# 경위가 담긴 설문에서 확인).
CONTENT_BLOCKED_MARKER = "[AI 정책상 처리 불가]"


# 거부되면 사건 경위 서술(q2)만 빼고 한 번 더 요청해 만든 초안 표시 — 사건
# 경위 문단은 관리자가 직접 보완해야 한다는 뜻(2026-10).
NARRATIVE_OMITTED_MARKER = "[사건 경위 제외 생성]"


def is_narrative_omitted_draft(draft_text: str) -> bool:
    return NARRATIVE_OMITTED_MARKER in draft_text


def _without_narrative(survey_responses: dict, has_admin_summary: bool) -> dict:
    """사건 경위 서술(신형 q2 / 구형 사건내용)만 비운 사본. 이 문항은 고객이
    사건을 자유롭게 서술하는 칸이라 구글 정책 거부가 주로 여기서 걸린다.
    단어를 골라 지우는 게 아니라 문항 전체를 빼서, 원문이 왜곡되지 않게 한다."""
    placeholder = (
        "(사건 경위는 아래 '추가 지시'의 관리자 요약을 참고)"
        if has_admin_summary
        else "(사건 경위는 관리자가 별도로 보완 예정. 일반적인 표현으로만 작성)"
    )
    copy = dict(survey_responses)
    for key in ("q2", "사건내용"):
        if key in copy:
            copy[key] = placeholder
    return copy


def is_content_blocked_draft(draft_text: str) -> bool:
    return CONTENT_BLOCKED_MARKER in draft_text


def _block_reason(response) -> str | None:
    fb = getattr(response, "prompt_feedback", None)
    reason = getattr(fb, "block_reason", None) if fb else None
    if reason:
        return str(reason)
    for cand in getattr(response, "candidates", None) or []:
        fr = str(getattr(cand, "finish_reason", "") or "")
        if any(k in fr for k in ("SAFETY", "PROHIBITED", "BLOCKLIST", "SPII")):
            return fr
    return None


def is_dummy_draft(draft_text: str) -> bool:
    return DUMMY_DRAFT_MARKER in draft_text


def is_transient_overload_draft(draft_text: str) -> bool:
    return TRANSIENT_OVERLOAD_MARKER in draft_text


def _is_transient_overload(exc: Exception) -> bool:
    # google.genai.errors.APIError 는 .code(int)/.status(str) 를 갖는다
    # (예: code=503, status="UNAVAILABLE"). 그 외 라이브러리가 바뀌어도
    # 최소한 메시지 문구로는 판별되게 문자열 검사도 함께 둔다.
    code = getattr(exc, "code", None)
    status_field = getattr(exc, "status", None)
    if code == 503 or status_field == "UNAVAILABLE":
        return True
    text = str(exc).lower()
    return "unavailable" in text or "high demand" in text or "overloaded" in text


def _is_worth_retrying(exc: Exception) -> bool:
    # 503(일시적 과부하) 뿐 아니라 429(RESOURCE_EXHAUSTED, 분당 요청 한도 등)도
    # 짧게 재시도하면 풀리는 경우가 많다 — 설문 제출 시 자동으로 도는 첫 시도가
    # 하필 그 짧은 스파이크에 걸려 곧바로 더미로 폴백되던 문제(2026-09 발견,
    # 관리자가 수동으로 "다시 생성"을 누르면 그새 스파이크가 지나가 있어서
    # 잘 되던 것과 대비됨). 백그라운드 태스크라 몇 초 더 걸려도 사용자 응답을
    # 막지 않으므로 부담 없이 재시도한다.
    if _is_transient_overload(exc):
        return True
    code = getattr(exc, "code", None)
    status_field = getattr(exc, "status", None)
    return code == 429 or status_field == "RESOURCE_EXHAUSTED"


def generate_counseling_draft(
    survey_responses: dict,
    course_title: str,
    extra_instructions: str = "",
    max_attempts: int = 3,
    call_notes: list[str] | None = None,
) -> str:
    if not settings.GEMINI_API_KEY:
        logger.info("GEMINI_API_KEY 미설정 — 더미 초안 반환")
        return _dummy_draft(survey_responses, course_title)

    from google import genai
    from google.genai import types

    client = genai.Client(api_key=settings.GEMINI_API_KEY)
    contents = _format_user_prompt(survey_responses, course_title, extra_instructions, call_notes)

    # 설문 제출 직후 자동으로 도는 첫 시도가 503/429 같은 짧은 스파이크에
    # 걸리면 그 자리에서 바로 더미로 폴백되고, 몇 분 뒤 관리자가 수동으로
    # "다시 생성"을 누르면(그새 스파이크가 지나가) 멀쩡히 되는 문제가 있었다
    # (2026-09 발견). 최대 3회, 스파이크가 지나갈 시간을 주기 위해 점점
    # 늘어나는 간격(4초/8초)으로 재시도한 뒤에만 더미로 폴백한다.
    #
    # max_attempts 는 호출부가 조절한다 — 이건 백그라운드 태스크(설문 제출
    # 직후 자동 생성) 기준값이고, 관리자가 브라우저에서 기다리는 동기 요청
    # (admin.py regenerate_draft)은 재시도 대기(최대 12초)로 요청이 오래
    # 걸리면 안 되니 거기서는 더 작은 값을 넘겨받는다.
    last_exc: Exception | None = None
    for attempt in range(max_attempts):
        try:
            response = client.models.generate_content(
                model=settings.GEMINI_MODEL,
                contents=contents,
                config=types.GenerateContentConfig(system_instruction=SYSTEM_PROMPT),
            )
            text = (response.text or "").strip()
            if text:
                return text
            reason = _block_reason(response)
            if reason:
                logger.warning("Gemini 가 설문 내용을 정책상 거부: %s — 사건 경위 제외 후 재요청", reason)
                return _retry_without_narrative(
                    client, types, survey_responses, course_title, extra_instructions, call_notes
                )
            return _dummy_draft(survey_responses, course_title)
        except Exception as e:  # noqa: BLE001
            last_exc = e
            if attempt < max_attempts - 1 and _is_worth_retrying(e):
                delay = 4 * (attempt + 1)
                logger.warning(
                    "Gemini API 호출 실패(%d번째 시도) — %d초 후 재시도: %s",
                    attempt + 1,
                    delay,
                    e,
                )
                time.sleep(delay)
                continue
            break

    # 키가 유효하지 않거나(발급/설정 오류), 재시도로도 안 풀리는 쿼터 초과,
    # 네트워크 오류 등 — 원인이 무엇이든 호출자는 반드시 초안 텍스트를
    # 받아야 흐름이 끊기지 않는다(설문 자동 초안 생성 실패 시 아무 신호
    # 없이 조용히 멈추는 사고를 방지). 실제 원인은 로그로 남기고, 눈에
    # 띄는 더미 텍스트로 폴백해 관리자가 반드시 재검토하게 한다.
    logger.exception("Gemini API 호출 실패 — 더미 초안으로 폴백", exc_info=last_exc)
    return _dummy_draft(
        survey_responses,
        course_title,
        transient=last_exc is not None and _is_transient_overload(last_exc),
    )


def _retry_without_narrative(
    client, types, survey_responses: dict, course_title: str,
    extra_instructions: str, call_notes: list[str] | None,
) -> str:
    has_summary = bool((extra_instructions or "").strip())
    contents = _format_user_prompt(
        _without_narrative(survey_responses, has_summary), course_title, extra_instructions, call_notes
    )
    try:
        response = client.models.generate_content(
            model=settings.GEMINI_MODEL,
            contents=contents,
            config=types.GenerateContentConfig(system_instruction=SYSTEM_PROMPT),
        )
        text = (response.text or "").strip()
    except Exception:  # noqa: BLE001
        logger.exception("사건 경위 제외 재요청 실패")
        text = ""
    if not text:
        return _dummy_draft(survey_responses, course_title, blocked=True)
    if has_summary:
        # 관리자가 사건 요약을 직접 넣어준 경우라 따로 보완할 게 없다.
        return text
    note = (
        f"※ {NARRATIVE_OMITTED_MARKER} 구글 AI가 사건 경위 서술을 정책상 처리하지 않아"
        " 그 부분을 빼고 만든 초안입니다. 사건 경위 문단을 직접 보완하거나, '추가 지시'에"
        " 사건을 한두 줄로 요약해 넣고 'LLM 다시 돌리기'를 눌러 주세요. (발급 전 이 줄은 지워주세요)"
    )
    if "[상담배경]" in text:
        return text.replace("[상담배경]", f"[상담배경]\n{note}", 1)
    return f"{note}\n{text}"


def _dummy_draft(
    survey_responses: dict, course_title: str, transient: bool = False, blocked: bool = False
) -> str:
    """AI 초안 생성이 불가능하거나 실패했을 때 대신 반환하는 더미 초안.
    document_generator 가 기대하는 [상담배경]/[상담내용] 섹션 포맷 유지.
    """
    if blocked:
        cause_line = "1. " + (
            f"{DUMMY_DRAFT_MARKER} {CONTENT_BLOCKED_MARKER} 구글 AI가 입력 내용(사건 경위 등)을"
            " 정책상 처리하지 않아 자동 생성이 불가합니다(사건 경위를 빼고 다시 요청해도"
            " 거부됨). 설문 응답을 보고 직접 작성해 주세요."
        )
    elif transient:
        cause_line = (
            f"1. 본 초안은 {DUMMY_DRAFT_MARKER}으로, {TRANSIENT_OVERLOAD_MARKER}"
            " Google Gemini 서버가 일시적으로 과부하 상태라 자동 생성에 실패하여"
            " 대신 표시됨 — 저희 쪽 문제가 아니니 잠시 후 '다시 생성'을 눌러주세요."
        )
    else:
        cause_line = (
            f"1. 본 초안은 {DUMMY_DRAFT_MARKER}으로, AI 자동 초안 생성이"
            " 불가능하거나 실패하여 대신 표시됨(관리자 확인 필요)."
        )
    return dedent(
        f"""\
        [상담배경]
        {cause_line}
        2. 내담자는 '{course_title}' 교육 과정을 이수하고 본 상담에 참여함.
        3. 본 상담은 내담자의 심리상태 평가 및 재범방지 계획 수립을 목적으로 진행됨.

        [상담내용]
        1. 내담자는 사건에 대해 인식하고 있으며 반성의 의지를 보임.
        2. 내담자의 심리적 특성에 대한 추가 평가가 필요함.
        3. 향후 재범 방지를 위한 구체적인 계획 수립이 권고됨.
        4. 가족 및 직장 등 지지체계 확인이 필요함.
        5. 본 초안은 더미 텍스트로 실제 발송 전 반드시 검토 후 재작성이 필요함. 재범 가능성은 추가 평가를 통해 판단 가능함.
        """
    )


# ---------- 전화 심화상담(15분 x 3회) 전용 — 회차별 양식 -----------------------
#
# "기본"(서면) 상담의 [상담배경]/[상담내용] 2섹션 양식과 전화 심화상담 양식은
# 실제 제출 서류 자체가 다르다(상담회차 표 + 회차별 상담내용/상담의견 + 종합의견)
# — document_generator.fill_phone_counseling_template 이 기대하는 7개 섹션
# 마커를 그대로 출력하도록 프롬프트도 별도로 둔다(2026-10).

PHONE_SYSTEM_PROMPT = dedent(
    """\
    당신은 한국범죄예방교육센터 소속 전문 심리상담사입니다.
    전화로 15분씩 3회 진행된 심화심리상담의 각 회차 통화 메모를 바탕으로,
    법원 제출용 "심화심리상담 의견서" 초안을 작성합니다.

    출력 형식 (엄격):
    - 아래 7개 섹션만, 이 순서 그대로 출력: [1회차 상담내용] [1회차 상담의견]
      [2회차 상담내용] [2회차 상담의견] [3회차 상담내용] [3회차 상담의견] [종합의견]
    - 다른 헤더(수신/참조/발신/일자/제목/인적사항 등) 절대 추가하지 말 것.
    - Markdown 금지: #, ##, **굵게**, *기울임*, --- 등 사용 금지.
    - 각 섹션은 번호 없이 2~4문장의 평문 단락으로 작성.
    - 문장 끝맺음: ~함. ~음. ~있음. (공문서 어체)
    - 해당 회차 메모가 "(미기록)"이면 그 회차의 [N회차 상담내용]/[N회차 상담의견]에는
      "아직 진행되지 않은 회차임." 한 문장만 쓸 것 — 내용을 추측해서 지어내지 말 것.
    - [N회차 상담내용]: 그 회차 통화 메모에 근거한 사실 중심 요약.
    - [N회차 상담의견]: 상담사 관점의 평가·소견(심리상태, 태도 변화, 인식 개선 등).
    - [종합의견]: 기록된 회차 전체를 종합한 최종 소견 — 피해자 공감, 반성의 진정성,
      재범 방지 의지를 강조하고, 마지막 문장은 재범 가능성 낮음으로 마무리할 것.
    - 내담자가 적은 교육(본 센터·타 기관)은 교육명을 살려 반영하되, 신청함 / 수강 중임 /
      이수함(완료)을 구분할 것. 신청만 했거나 수강 중인 교육을 "이수함"으로 쓰지 말 것.
    """
)


def _format_phone_user_prompt(
    survey_responses: dict,
    call_notes: list[str | None],
    extra_instructions: str = "",
) -> str:
    personal = survey_responses.get("personal")
    personal_summary = (
        _format_personal(personal) if isinstance(personal, dict) else "(인적사항 미입력)"
    )
    rounds_block = "\n\n".join(
        f"[{i}회차 통화 메모]\n{(note or '').strip() or '(미기록)'}"
        for i, note in enumerate(call_notes, start=1)
    )
    base = dedent(
        f"""\
        다음 정보를 바탕으로 전화 심화상담 의견서 초안을 작성해 주세요.

        [내담자 인적사항]
        {personal_summary}

        {rounds_block}
        """
    )
    extra = (extra_instructions or "").strip()
    if extra:
        base += dedent(
            f"""

            [추가 지시 (관리자 요청)]
            아래 지시사항을 반영하여 작성해 주세요. 다만 출력 형식 규칙(7개 섹션
            마커, Markdown 금지)은 그대로 유지할 것.
            {extra}
            """
        )
    return base


def generate_phone_counseling_draft(
    survey_responses: dict,
    call_notes: list[str | None],
    extra_instructions: str = "",
    max_attempts: int = 3,
) -> str:
    if not settings.GEMINI_API_KEY:
        logger.info("GEMINI_API_KEY 미설정 — 더미 초안 반환")
        return _dummy_phone_draft(call_notes)

    from google import genai
    from google.genai import types

    client = genai.Client(api_key=settings.GEMINI_API_KEY)
    contents = _format_phone_user_prompt(survey_responses, call_notes, extra_instructions)

    last_exc: Exception | None = None
    for attempt in range(max_attempts):
        try:
            response = client.models.generate_content(
                model=settings.GEMINI_MODEL,
                contents=contents,
                config=types.GenerateContentConfig(system_instruction=PHONE_SYSTEM_PROMPT),
            )
            text = (response.text or "").strip()
            if text:
                return text
            reason = _block_reason(response)
            if reason:
                logger.warning("Gemini 가 통화 메모 내용을 정책상 거부: %s", reason)
                return _dummy_phone_draft(call_notes, blocked=True)
            return _dummy_phone_draft(call_notes)
        except Exception as e:  # noqa: BLE001
            last_exc = e
            if attempt < max_attempts - 1 and _is_worth_retrying(e):
                delay = 4 * (attempt + 1)
                logger.warning(
                    "Gemini API 호출 실패(%d번째 시도) — %d초 후 재시도: %s",
                    attempt + 1,
                    delay,
                    e,
                )
                time.sleep(delay)
                continue
            break

    logger.exception("Gemini API 호출 실패 — 더미 초안으로 폴백", exc_info=last_exc)
    return _dummy_phone_draft(
        call_notes, transient=last_exc is not None and _is_transient_overload(last_exc)
    )


def _dummy_phone_draft(
    call_notes: list[str | None], transient: bool = False, blocked: bool = False
) -> str:
    """document_generator.fill_phone_counseling_template 이 기대하는 7개
    섹션 마커 포맷을 유지하는 더미 초안."""
    if blocked:
        cause_line = (
            f"{DUMMY_DRAFT_MARKER} {CONTENT_BLOCKED_MARKER} 구글 AI가 입력 내용(사건 경위 등)을"
            " 정책상 처리하지 않아 자동 생성이 불가합니다(사건 경위를 빼고 다시 요청해도"
            " 거부됨). 설문 응답을 보고 직접 작성해 주세요."
        )
    elif transient:
        cause_line = (
            f"{DUMMY_DRAFT_MARKER} {TRANSIENT_OVERLOAD_MARKER} Google Gemini 서버가"
            " 일시적으로 과부하 상태라 자동 생성에 실패하여 대신 표시됨 — 저희 쪽"
            " 문제가 아니니 잠시 후 '다시 생성'을 눌러주세요."
        )
    else:
        cause_line = (
            f"{DUMMY_DRAFT_MARKER} AI 자동 초안 생성이 불가능하거나 실패하여 대신"
            " 표시됨(관리자 확인 필요)."
        )
    sections = []
    for i, note in enumerate(call_notes, start=1):
        has_note = bool((note or "").strip())
        sections.append(f"[{i}회차 상담내용]\n{cause_line if i == 1 else ''}\n{note or '(미기록)'}".strip())
        sections.append(
            f"[{i}회차 상담의견]\n{'내담자의 상담 태도 및 인식 변화에 대한 소견 필요.' if has_note else '아직 진행되지 않은 회차임.'}"
        )
    sections.append("[종합의견]\n본 초안은 더미 텍스트로 실제 발송 전 반드시 검토 후 재작성이 필요함.")
    return "\n\n".join(sections)


__all__ = [
    "generate_counseling_draft",
    "generate_phone_counseling_draft",
    "is_dummy_draft",
    "is_transient_overload_draft",
    "DUMMY_DRAFT_MARKER",
    "CONTENT_BLOCKED_MARKER",
    "NARRATIVE_OMITTED_MARKER",
    "is_narrative_omitted_draft",
    "is_content_blocked_draft",
    "TRANSIENT_OVERLOAD_MARKER",
]
