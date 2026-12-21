// AI 기능(AI 추천 일정, AI 동선 최적화)을 쓸 수 있는지. 서비스에서는 아직 열지 않아(적지 않으면 false) 개발 중이라고 알리고,
// 개발용은 frontend/.env에 VITE_AI_ENABLED=true를 적는다. 서버는 같은 뜻의 AI_ENABLED로 AI 실행을 막으므로 두 값을 함께 바꾼다.
// 시간표는 AI를 쓰지 않아 이 값과 상관없다
export const AI_ENABLED = import.meta.env.VITE_AI_ENABLED === "true";
