import { ChevronLeft, ChevronRight } from "lucide-react";
import { Link } from "react-router-dom";

// 내 여행 페이지의 쪽 주소. 첫 쪽은 쪽 번호 없이 둔다
export function myTripsPath(page: number): string {
  return page === 1 ? "/my-trips" : `/my-trips?page=${page}`;
}

interface TripPaginationProps {
  page: number;
  pageCount: number;
}

// 내 여행 쪽 번호. 쪽은 주소에 남겨 여행을 열었다가 뒤로 가도 보던 쪽으로 돌아온다.
// 첫 쪽에서는 이전, 마지막 쪽에서는 다음을 흐리게 두고 누를 수 없게 한다
export default function TripPagination({ page, pageCount }: TripPaginationProps) {
  const pages = Array.from({ length: pageCount }, (_, index) => index + 1);

  return (
    <nav className="my-trips-pagination" aria-label="내 여행 쪽">
      {page > 1 ? (
        <Link className="my-trips-pagination-item" to={myTripsPath(page - 1)} aria-label="이전 쪽">
          <ChevronLeft aria-hidden="true" />
        </Link>
      ) : (
        <span className="my-trips-pagination-item is-disabled" aria-hidden="true">
          <ChevronLeft />
        </span>
      )}
      {pages.map((number) => (
        <Link
          key={number}
          className={`my-trips-pagination-item ${number === page ? "is-current" : ""}`.trim()}
          to={myTripsPath(number)}
          aria-current={number === page ? "page" : undefined}
        >
          {number}
        </Link>
      ))}
      {page < pageCount ? (
        <Link className="my-trips-pagination-item" to={myTripsPath(page + 1)} aria-label="다음 쪽">
          <ChevronRight aria-hidden="true" />
        </Link>
      ) : (
        <span className="my-trips-pagination-item is-disabled" aria-hidden="true">
          <ChevronRight />
        </span>
      )}
    </nav>
  );
}
