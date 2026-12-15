import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { TradeInCalculator } from './components/trade-in/TradeInCalculator';
import { connectCalculatorFrame } from './lib/trade-in-calculator-frame';
import './styles/trade-in-calculator.css';

const root = document.getElementById('trade-in-calculator-root')!;
const pathname = window.location.pathname;
const preview = pathname.startsWith('/trade-in-calculator/preview/');
const id = pathname.match(/\/([\da-f-]{36})(?:\/frame)?\/?$/iu)?.[1] || '';
const embedded = !preview && window.parent !== window;
const onStepChange = embedded && id ? connectCalculatorFrame(root, id) : undefined;
const queryClient = new QueryClient({
  defaultOptions: { queries: { refetchOnWindowFocus: false } }
});

createRoot(root).render(<StrictMode>
  <QueryClientProvider client={queryClient}>
    <TradeInCalculator widgetId={id} preview={preview} embedded={embedded} onStepChange={onStepChange} />
  </QueryClientProvider>
</StrictMode>);
