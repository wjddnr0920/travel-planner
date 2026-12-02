import { Link } from "react-router-dom";

export default function TopNav() {
  return (
    <header className="top-nav">
      <Link className="brand" to="/">
        JOURNEY
      </Link>
      <nav className="top-links">
        <Link to="/">Main</Link>
        <Link to="/trip-info">Trip Info</Link>
      </nav>
    </header>
  );
}
