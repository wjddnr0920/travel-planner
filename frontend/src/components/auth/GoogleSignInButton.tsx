import googleLogo from "../../assets/google-g.png";

interface GoogleSignInButtonProps {
  // 구글로 옮겨 가는 중인지. 그동안은 다시 누를 수 없다
  busy: boolean;
  onClick: () => void;
}

// 구글 로그인 버튼. 구글의 버튼 규칙(로고·문구·색)을 따른다: 로고는 구글이 나눠 주는 그림을 20px 그대로 쓰고,
// 흰 바탕에 테두리 #747775·글자 #1F1F1F를 쓴다. 문구는 구글 버튼의 한국어 문구와 같다
export default function GoogleSignInButton({ busy, onClick }: GoogleSignInButtonProps) {
  return (
    <button type="button" className="google-sign-in-button" disabled={busy} aria-busy={busy} onClick={onClick}>
      <img src={googleLogo} alt="" width={20} height={20} />
      <span>Google 계정으로 로그인</span>
    </button>
  );
}
