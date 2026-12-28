import axios from 'axios';
import { assessmentTracking } from '../src/utils/API/ApiCalls';

jest.mock('axios', () => ({ request: jest.fn() }));
jest.mock('react-native-config', () => ({ API_URL: 'https://api.test' }));
jest.mock('react-native-uuid', () => ({ v4: () => 'attempt-1' }));
jest.mock('../src/utils/API/EndUrls', () => ({ AssessmentCreate: 'https://api.test/create' }));
jest.mock('../src/utils/API/AuthService', () => ({ storeTenantAssessment: jest.fn() }));
jest.mock('../src/utils/JsHelper/Helper', () => ({
  getDataFromStorage: async () => 'token',
  getTentantId: async () => 'tenant',
}));

test('a result queued by an older app version is sent small, with its original score and date', async () => {
  axios.request.mockResolvedValue({ data: { responseCode: 201 } });
  const img = `<img src="data:image/png;base64,${'iVBORw0K'.repeat(400000)}">`;
  const local = '<img src="http://localhost:8080/do_1/images/a.png">';
  const row = JSON.stringify({
    scoreDetails: [
      { sectionId: 's', data: [
        { item: { id: 'q1', title: img }, score: 2, resvalues: [{ label: local, value: 1 }] },
        { item: { id: 'q2', title: 'text' }, score: 1, resvalues: [] },
      ] },
    ],
    identifierWithoutImg: 'do_1', maxScore: 5, seconds: 30, userId: 'u',
    lastAttemptedOn: '2026-12-01T00:00:00.000Z', courseId: 'c', unitId: 'n',
  });
  const p = JSON.parse(row);
  const res = await assessmentTracking(p.scoreDetails, p.identifierWithoutImg, p.maxScore,
    p.seconds, p.userId, p.lastAttemptedOn, p.courseId, p.unitId);
  const body = axios.request.mock.calls[0][0].data;
  expect(row.length).toBeGreaterThan(3000000);
  expect(body.length).toBeLessThan(102400);
  expect(res.response.responseCode).toBe(201);
  const sent = JSON.parse(body);
  expect(sent).toMatchObject({ totalScore: 3, totalMaxScore: 5, contentId: 'do_1',
    userId: 'u', courseId: 'c', unitId: 'n', lastAttemptedOn: '2026-12-01T00:00:00.000Z' });
  expect(sent.assessmentSummary[0].data[0]).toMatchObject({
    item: { id: 'q1', title: '[image]' }, resvalues: [{ label: '[image]', value: 1 }] });
});
