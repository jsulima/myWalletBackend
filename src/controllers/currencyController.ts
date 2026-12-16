import { Request, Response } from 'express';
import { fetchCurrencyRates, refreshCurrencyRates } from '../services/currencyService';

export const getCurrencyRates = async (req: Request, res: Response) => {
  try {
    const rates = await fetchCurrencyRates();
    res.json(rates);
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch currency rates' });
  }
};

export const refreshRates = async (req: Request, res: Response) => {
  try {
    const snapshot = await refreshCurrencyRates();
    res.json(snapshot);
  } catch (error) {
    console.error('Manual currency rate refresh failed:', error);
    res.status(500).json({ error: 'Failed to refresh currency rates' });
  }
};
