import { createRoot } from 'react-dom/client';
import { SellerApp } from './seller-photos/SellerApp';
import './styles/app.css';
import './seller-photos/seller.css';

const root = createRoot(document.getElementById('root')!);
function showSelection() {
  const token = location.hash.slice(1);
  root.render(<SellerApp key={token} token={token} />);
}
window.addEventListener('hashchange', showSelection);
showSelection();
