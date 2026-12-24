import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { ApiClient } from './api/client.ts';
import { ConnectPage } from './features/connections/ConnectPage.tsx';
import './styles/tokens.css';
import './styles/app.css';

const root = document.getElementById('root');
if (!root) throw new Error('화면 진입점을 찾을 수 없습니다');
// PC 연결 프로그램이 여는 주소는 메뉴 없이 연결 화면만 보여 준다.
createRoot(root).render(location.hash.startsWith('#/connect/') ? <ConnectPage client={new ApiClient()} /> : <App />);
