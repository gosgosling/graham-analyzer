import { lazy } from 'react';

const localPage = {
  path: '/portfolio',
  label: 'Портфель',
  component: lazy(() => import('./pages/PortfolioPage')),
};

export default localPage;
