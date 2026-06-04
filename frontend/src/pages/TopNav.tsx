import { Link } from "react-router-dom";

export default function TopNav({ isPlanPage }: { isPlanPage: boolean }) {
  return (
    <header className={`top-nav ${isPlanPage ? "top-nav-plan" : ""}`}>
      <Link className="brand" to="/">
        JOURNEY
      </Link>
      <nav className="top-links">
        <Link to="/">Main</Link>
        <Link to="/trip-info">Trip Info</Link>
        <Link to="/plan">Plan Board</Link>
      </nav>
    </header>
  );
}
