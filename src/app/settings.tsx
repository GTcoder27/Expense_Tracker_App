import { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { useFocusEffect } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { BottomTabInset, MaxContentWidth, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import {
  CloudProviderId,
  deleteProviderKey,
  fetchOllamaModels,
  getOllamaEndpoint,
  listProviders,
  OllamaModelInfo,
  ProviderInfo,
  saveProviderKey,
  setOllamaEndpoint,
} from '@/lib/db';

const PROVIDER_HINTS: Record<CloudProviderId, string> = {
  openai: 'sk-...',
  gemini: 'AIza...',
  claude: 'sk-ant-...',
};

export default function SettingsScreen() {
  const theme = useTheme();
  const [providers, setProviders] = useState<ProviderInfo[]>([]);
  const [keyInputs, setKeyInputs] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [savingProvider, setSavingProvider] = useState<CloudProviderId | null>(null);

  const [ollamaInput, setOllamaInput] = useState('');
  const [ollamaModels, setOllamaModels] = useState<OllamaModelInfo[]>([]);
  const [ollamaTesting, setOllamaTesting] = useState(false);
  const [ollamaError, setOllamaError] = useState<string | null>(null);

  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const testOllama = useCallback(async (endpoint: string) => {
    if (!endpoint) {
      setOllamaModels([]);
      setOllamaError(null);
      return;
    }
    setOllamaTesting(true);
    setOllamaError(null);
    try {
      const models = await fetchOllamaModels(endpoint);
      setOllamaModels(models);
    } catch (err) {
      setOllamaModels([]);
      setOllamaError(err instanceof Error ? err.message : 'Could not reach Ollama endpoint.');
    } finally {
      setOllamaTesting(false);
    }
  }, []);

  const loadSettings = useCallback(async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const [list, endpoint] = await Promise.all([listProviders(), getOllamaEndpoint()]);
      setProviders(list);
      setOllamaInput(endpoint);
      if (endpoint) {
        await testOllama(endpoint);
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Failed to load settings from SQLite.'
      );
    } finally {
      setLoading(false);
    }
  }, [testOllama]);

  useFocusEffect(
    useCallback(() => {
      loadSettings();
    }, [loadSettings])
  );

  const handleSaveOllama = async () => {
    setErrorMessage(null);
    setStatusMessage(null);
    const normalized = await setOllamaEndpoint(ollamaInput);
    setOllamaInput(normalized);
    if (!normalized) {
      setOllamaModels([]);
      setOllamaError(null);
      setStatusMessage('Cleared Ollama endpoint.');
      return;
    }
    await testOllama(normalized);
    setStatusMessage(`Saved Ollama endpoint: ${normalized}`);
  };

  const handleSaveKey = async (providerId: CloudProviderId) => {
    const value = (keyInputs[providerId] ?? '').trim();
    if (!value) {
      setErrorMessage('Please enter an API key before saving.');
      return;
    }

    setSavingProvider(providerId);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      await saveProviderKey(providerId, value);
      setKeyInputs((prev) => ({ ...prev, [providerId]: '' }));
      setStatusMessage(`Saved API key for ${providerId.toUpperCase()} in local SQLite.`);
      await loadSettings();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to save API key.');
    } finally {
      setSavingProvider(null);
    }
  };

  const handleDeleteKey = async (providerId: CloudProviderId, label: string) => {
    const confirmDelete = async () => {
      setSavingProvider(providerId);
      setErrorMessage(null);
      setStatusMessage(null);
      try {
        await deleteProviderKey(providerId);
        setStatusMessage(`Removed API key for ${label}.`);
        await loadSettings();
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : 'Failed to delete API key.');
      } finally {
        setSavingProvider(null);
      }
    };

    if (Platform.OS === 'web') {
      await confirmDelete();
      return;
    }

    Alert.alert('Remove API Key', `Remove saved API key for ${label}?`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: confirmDelete },
    ]);
  };

  return (
    <ThemedView style={styles.root}>
      <SafeAreaView style={styles.safeArea}>
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}>
          <View style={styles.header}>
            <ThemedText type="subtitle">Settings</ThemedText>
            <ThemedText type="small" themeColor="textSecondary">
              Configure your PC Ollama ngrok endpoint and cloud LLM API keys. All unlocked models
              appear on the Home screen.
            </ThemedText>
          </View>

          {statusMessage ? (
            <View style={[styles.banner, styles.successBanner]}>
              <ThemedText type="small" style={styles.successText}>
                {statusMessage}
              </ThemedText>
            </View>
          ) : null}

          {errorMessage ? (
            <View style={[styles.banner, styles.errorBanner]}>
              <ThemedText type="small" style={styles.errorText}>
                {errorMessage}
              </ThemedText>
            </View>
          ) : null}

          {/* Ollama via ngrok Card */}
          <ThemedView type="backgroundElement" style={styles.card}>
            <View style={styles.cardHeader}>
              <View style={styles.cardTitleGroup}>
                <ThemedText type="smallBold">Ollama (PC via ngrok)</ThemedText>
                <ThemedText type="small" themeColor="textSecondary">
                  Connect directly to Ollama running on your PC
                </ThemedText>
              </View>
              <View
                style={[
                  styles.badge,
                  ollamaModels.length > 0
                    ? styles.badgeConfigured
                    : ollamaError
                      ? styles.badgeError
                      : styles.badgeMissing,
                ]}>
                <ThemedText
                  type="code"
                  style={
                    ollamaModels.length > 0
                      ? styles.badgeTextOk
                      : ollamaError
                        ? styles.errorText
                        : styles.badgeTextMissing
                  }>
                  {ollamaTesting
                    ? 'CHECKING'
                    : ollamaModels.length > 0
                      ? `${ollamaModels.length} MODELS`
                      : ollamaError
                        ? 'OFFLINE'
                        : 'NOT SET'}
                </ThemedText>
              </View>
            </View>

            <TextInput
              value={ollamaInput}
              onChangeText={setOllamaInput}
              placeholder="https://your-tunnel.ngrok-free.dev"
              placeholderTextColor={theme.textSecondary}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              style={[
                styles.input,
                {
                  color: theme.text,
                  borderColor: theme.backgroundSelected,
                  backgroundColor: theme.background,
                },
              ]}
            />

            {ollamaError ? (
              <ThemedText type="small" style={styles.errorText}>
                {ollamaError}
              </ThemedText>
            ) : ollamaModels.length > 0 ? (
              <ThemedText type="code" themeColor="textSecondary">
                Detected: {ollamaModels.map((m) => m.name).join(', ')}
              </ThemedText>
            ) : null}

            <View style={styles.actionsRow}>
              <Pressable
                disabled={ollamaTesting}
                style={[styles.primaryButton, ollamaTesting && styles.disabledButton]}
                onPress={handleSaveOllama}>
                <ThemedText type="smallBold" style={styles.primaryButtonText}>
                  {ollamaTesting ? 'Connecting...' : 'Save & Test'}
                </ThemedText>
              </Pressable>

              {ollamaInput ? (
                <Pressable
                  disabled={ollamaTesting}
                  style={styles.dangerButton}
                  onPress={async () => {
                    setOllamaInput('');
                    await setOllamaEndpoint('');
                    setOllamaModels([]);
                    setOllamaError(null);
                  }}>
                  <ThemedText type="smallBold" style={styles.dangerButtonText}>
                    Clear
                  </ThemedText>
                </Pressable>
              ) : null}
            </View>
          </ThemedView>

          {/* Cloud LLM Providers */}
          {loading ? (
            <View style={styles.loadingBox}>
              <ActivityIndicator size="small" color={theme.text} />
              <ThemedText type="small" themeColor="textSecondary">
                Loading providers...
              </ThemedText>
            </View>
          ) : (
            providers.map((provider) => {
              const cloudId = provider.id as CloudProviderId;
              const isSaving = savingProvider === cloudId;
              return (
                <ThemedView key={provider.id} type="backgroundElement" style={styles.card}>
                  <View style={styles.cardHeader}>
                    <View style={styles.cardTitleGroup}>
                      <ThemedText type="smallBold">{provider.label}</ThemedText>
                      <ThemedText type="small" themeColor="textSecondary">
                        Models: {provider.models.map((m) => m.label).join(', ')}
                      </ThemedText>
                    </View>
                    <View
                      style={[
                        styles.badge,
                        provider.has_key ? styles.badgeConfigured : styles.badgeMissing,
                      ]}>
                      <ThemedText
                        type="code"
                        style={provider.has_key ? styles.badgeTextOk : styles.badgeTextMissing}>
                        {provider.has_key ? 'SAVED' : 'NOT SET'}
                      </ThemedText>
                    </View>
                  </View>

                  {provider.has_key && provider.masked_key ? (
                    <ThemedText type="code" themeColor="textSecondary">
                      Active key: {provider.masked_key}
                    </ThemedText>
                  ) : null}

                  <TextInput
                    value={keyInputs[provider.id] ?? ''}
                    onChangeText={(text) =>
                      setKeyInputs((prev) => ({ ...prev, [provider.id]: text }))
                    }
                    placeholder={
                      provider.has_key
                        ? 'Enter new API key to replace...'
                        : `Paste ${provider.label} API key (${PROVIDER_HINTS[cloudId]})`
                    }
                    placeholderTextColor={theme.textSecondary}
                    secureTextEntry
                    autoCapitalize="none"
                    autoCorrect={false}
                    style={[
                      styles.input,
                      {
                        color: theme.text,
                        borderColor: theme.backgroundSelected,
                        backgroundColor: theme.background,
                      },
                    ]}
                  />

                  <View style={styles.actionsRow}>
                    <Pressable
                      disabled={isSaving}
                      style={[styles.primaryButton, isSaving && styles.disabledButton]}
                      onPress={() => handleSaveKey(cloudId)}>
                      <ThemedText type="smallBold" style={styles.primaryButtonText}>
                        {isSaving ? 'Saving...' : provider.has_key ? 'Update Key' : 'Save Key'}
                      </ThemedText>
                    </Pressable>

                    {provider.has_key ? (
                      <Pressable
                        disabled={isSaving}
                        style={styles.dangerButton}
                        onPress={() => handleDeleteKey(cloudId, provider.label)}>
                        <ThemedText type="smallBold" style={styles.dangerButtonText}>
                          Remove
                        </ThemedText>
                      </Pressable>
                    ) : null}
                  </View>
                </ThemedView>
              );
            })
          )}
        </ScrollView>
      </SafeAreaView>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    alignItems: 'center',
  },
  safeArea: {
    flex: 1,
    width: '100%',
    maxWidth: MaxContentWidth,
  },
  scrollContent: {
    paddingHorizontal: Spacing.three,
    paddingTop: Platform.OS === 'web' ? 84 : Spacing.three,
    paddingBottom: BottomTabInset + Spacing.five,
    gap: Spacing.three,
  },
  header: {
    gap: Spacing.one,
  },
  banner: {
    padding: Spacing.three,
    borderRadius: Spacing.three,
  },
  successBanner: {
    backgroundColor: 'rgba(16, 185, 129, 0.14)',
  },
  successText: {
    color: '#10b981',
  },
  errorBanner: {
    backgroundColor: 'rgba(239, 68, 68, 0.14)',
  },
  errorText: {
    color: '#ef4444',
  },
  card: {
    padding: Spacing.three,
    borderRadius: Spacing.three,
    gap: Spacing.two,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: Spacing.two,
  },
  cardTitleGroup: {
    flex: 1,
    gap: 2,
  },
  badge: {
    paddingHorizontal: Spacing.two,
    paddingVertical: Spacing.one,
    borderRadius: Spacing.two,
  },
  badgeConfigured: {
    backgroundColor: 'rgba(16, 185, 129, 0.16)',
  },
  badgeError: {
    backgroundColor: 'rgba(239, 68, 68, 0.16)',
  },
  badgeMissing: {
    backgroundColor: 'rgba(107, 114, 128, 0.16)',
  },
  badgeTextOk: {
    color: '#10b981',
  },
  badgeTextMissing: {
    color: '#9ca3af',
  },
  input: {
    borderWidth: 1,
    borderRadius: Spacing.two,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two + 2,
    fontSize: 15,
  },
  actionsRow: {
    flexDirection: 'row',
    gap: Spacing.two,
    marginTop: Spacing.one,
  },
  primaryButton: {
    backgroundColor: '#2563eb',
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two + 2,
    borderRadius: Spacing.two,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryButtonText: {
    color: '#ffffff',
  },
  dangerButton: {
    backgroundColor: 'rgba(239, 68, 68, 0.14)',
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two + 2,
    borderRadius: Spacing.two,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dangerButtonText: {
    color: '#ef4444',
  },
  disabledButton: {
    opacity: 0.6,
  },
  loadingBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    paddingVertical: Spacing.four,
  },
});
