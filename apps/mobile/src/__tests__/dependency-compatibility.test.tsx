import React from 'react';
import { render, screen } from '@testing-library/react-native';
import { getStateFromPath } from '@react-navigation/native';
import { getPathFromState } from 'expo-router/build/fork/getPathFromState';
import Markdown from 'react-native-markdown-display';

describe('mobile dependency compatibility', () => {
  it('decodes an encoded query parameter through React Navigation', () => {
    const state = getStateFromPath('/schools/mit?name=MIT%20%26%20Co', {
      screens: { school: 'schools/:id' },
    });

    expect(state?.routes[0]).toMatchObject({
      name: 'school',
      params: { id: 'mit', name: 'MIT & Co' },
    });
  });

  it('encodes query parameters through Expo Router', () => {
    const path = getPathFromState(
      { routes: [{ name: 'school', params: { id: 'mit', name: 'MIT & Co' } }] },
      { screens: { school: 'schools/:id' } }
    );

    expect(path).toBe('/schools/mit?name=MIT%20%26%20Co');
  });

  it('renders formatted text through the mobile Markdown renderer', () => {
    render(<Markdown>**Admission note**</Markdown>);

    expect(screen.getByText('Admission note')).toBeTruthy();
  });
});
