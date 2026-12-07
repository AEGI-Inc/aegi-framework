/** AI 대화 실패 글. AI 창과 위협 상세 AI 조치 칸이 같이 쓴다 */
export const ASSISTANT_ERRORS: Record<string, string> = {
  login_required: '로그인이 만료되었습니다. 다시 로그인한 뒤 질문해 주세요.',
  not_configured: '질문 해석 모델이 설정되지 않았습니다. 기존 검색과 탐색을 사용할 수 있습니다.',
  bad_question: '질문 요청을 처리할 수 없습니다. 다시 질문해 주세요.',
  rate_limited: '요청이 많습니다. 잠시 후 다시 질문해 주세요.',
  model_timeout: '질문 해석 시간이 초과되었습니다. 다시 질문해 주세요.',
  invalid_plan: '질문 해석 결과를 확인할 수 없습니다. 다시 질문해 주세요.',
  model_unavailable: '질문 해석 모델에 연결할 수 없습니다. 다시 질문해 주세요.',
}
