import { useQuery } from '@tanstack/react-query';
import { apiClient, unwrapEnvelope } from '@/api/client';

export function useCurrency() {
  const config = useQuery({
    queryKey: ['admin', 'site-currency'],
    queryFn: async () => unwrapEnvelope(await apiClient.GET('/api/v1/guest/comm/config')),
    staleTime: 300_000,
  });
  const symbol = config.data?.currency_symbol?.trim();
  return symbol || '¥';
}
