import BrandLogo from "../BrandLogo";

// 메인 화면 맨 아래: 서비스 소개, 일정에 쓰는 데이터와 지도 음식 그림의 출처
export default function MainFooter() {
  return (
    <footer className="main-footer">
      <p className="main-footer-brand">
        <span className="main-footer-name">
          <BrandLogo />
        </span>
        <span>관광지와 음식점을 한 접시에</span>
      </p>
      <p className="main-footer-source">
        장소 정보와 대중교통 경로는 Google 지도, 식당 목록과 후기는 한국인 여행자의 커뮤니티 게시글을 바탕으로 해요.
        <br />
        지도의 음식 그림 일부는{" "}
        <a href="https://openmoji.org" target="_blank" rel="noreferrer">
          OpenMoji
        </a>
        (
        <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noreferrer">
          CC BY-SA 4.0
        </a>
        )를 썼어요.
      </p>
    </footer>
  );
}
