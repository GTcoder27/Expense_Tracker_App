import { useCallback, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { BottomTabInset, MaxContentWidth, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { AgentHistoryItem, getTodayIso, runExpenseAgent } from '@/lib/agent';
import {
  AvailableModel,
  getTotalExpense,
  listAvailableModels,
  ProviderId,
  selectActiveModel,
} from '@/lib/db';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'error';
  text: string;
  modelLabel?: string;
}

const SUGGESTIONS = [
  'Spent $12.50 on coffee and lunch today',
  'How much did I spend today?',
  'List all my expenses this week',
];

export default function HomeScreen() {
  const theme = useTheme();
  const listRef = useRef<FlatList<ChatMessage>>(null);

  const [models, setModels] = useState<AvailableModel[]>([]);
  const [selectedProvider, setSelectedProvider] = useState<ProviderId | null>(null);
  const [selectedModel, setSelectedModel] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [loadingModels, setLoadingModels] = useState(true);
  const [dbError, setDbError] = useState<string | null>(null);
  const [todayTotal, setTodayTotal] = useState<number>(0);

  const refreshHomeData = useCallback(async () => {
    setLoadingModels(true);
    setDbError(null);
    try {
      const [modelsRes, totalRes] = await Promise.all([
        listAvailableModels(),
        getTotalExpense(getTodayIso()),
      ]);
      setModels(modelsRes.models);
      setSelectedProvider(modelsRes.selected_provider);
      setSelectedModel(modelsRes.selected_model);
      setTodayTotal(totalRes.total);
    } catch (err) {
      setDbError(err instanceof Error ? err.message : 'Failed to initialize local SQLite database.');
    } finally {
      setLoadingModels(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      refreshHomeData();
    }, [refreshHomeData])
  );

  const activeModelObj = models.find(
    (m) => m.provider === selectedProvider && m.model === selectedModel
  );

  const handleSelectModel = async (item: AvailableModel) => {
    setPickerOpen(false);
    setSelectedProvider(item.provider);
    setSelectedModel(item.model);
    try {
      await selectActiveModel(item.provider, item.model);
    } catch {
      // Selection still applies for this session
    }
  };

  const handleNewChat = () => {
    setMessages([]);
  };

  const handleSend = async (overrideText?: string) => {
    const text = (overrideText ?? input).trim();
    if (!text || sending) return;

    if (!selectedProvider || !selectedModel) {
      router.push('/settings');
      return;
    }

    const history: AgentHistoryItem[] = messages
      .filter((m): m is ChatMessage & { role: 'user' | 'assistant' } => m.role !== 'error')
      .map((m) => ({ role: m.role, text: m.text }));

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text,
    };
    setMessages((prev) => [...prev, userMsg]);
    if (!overrideText) setInput('');
    setSending(true);

    try {
      const reply = await runExpenseAgent({
        provider: selectedProvider,
        model: selectedModel,
        history,
        message: text,
      });

      const aiMsg: ChatMessage = {
        id: `a-${Date.now()}`,
        role: 'assistant',
        text: reply,
        modelLabel: activeModelObj?.label ?? selectedModel,
      };
      setMessages((prev) => [...prev, aiMsg]);

      // Refresh today's SQLite total after tool calls
      try {
        const totalRes = await getTotalExpense(getTodayIso());
        setTodayTotal(totalRes.total);
      } catch {
        // Non-fatal
      }
    } catch (err) {
      const errMsg: ChatMessage = {
        id: `e-${Date.now()}`,
        role: 'error',
        text: err instanceof Error ? err.message : 'Failed to get response.',
      };
      setMessages((prev) => [...prev, errMsg]);
    } finally {
      setSending(false);
      setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), 80);
    }
  };

  return (
    <ThemedView style={styles.root}>
      <SafeAreaView style={styles.safeArea}>
        <KeyboardAvoidingView
          style={styles.keyboardView}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          keyboardVerticalOffset={Platform.OS === 'ios' ? 16 : 0}>
          {/* Top Bar */}
          <View style={styles.topBar}>
            <View style={styles.titleBlock}>
              <ThemedText type="smallBold" style={styles.headerTitle}>
                Expense Assistant
              </ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                Today: ${todayTotal.toFixed(2)}
              </ThemedText>
            </View>

            <View style={styles.topActions}>
              {models.length > 0 ? (
                <Pressable
                  style={[styles.modelButton, { backgroundColor: theme.backgroundElement }]}
                  onPress={() => setPickerOpen(true)}>
                  <ThemedText type="smallBold" numberOfLines={1} style={styles.modelButtonText}>
                    {activeModelObj
                      ? `${activeModelObj.provider_label}: ${activeModelObj.label}`
                      : 'Select Model'}
                  </ThemedText>
                  <ThemedText type="small" themeColor="textSecondary">
                    ▾
                  </ThemedText>
                </Pressable>
              ) : null}

              {messages.length > 0 ? (
                <Pressable
                  style={[styles.newChatButton, { backgroundColor: theme.backgroundElement }]}
                  onPress={handleNewChat}>
                  <ThemedText type="small">New</ThemedText>
                </Pressable>
              ) : null}
            </View>
          </View>

          {/* Status / Setup Banner */}
          {dbError ? (
            <ThemedView type="backgroundElement" style={styles.noticeCard}>
              <ThemedText type="small" style={styles.errorText}>
                {dbError}
              </ThemedText>
            </ThemedView>
          ) : !loadingModels && models.length === 0 ? (
            <ThemedView type="backgroundElement" style={styles.noticeCard}>
              <ThemedText type="smallBold">No LLM API Key Configured</ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                Add an OpenAI, Gemini, or Claude API key in Settings to unlock models and start
                chatting.
              </ThemedText>
              <Pressable style={styles.setupButton} onPress={() => router.push('/settings')}>
                <ThemedText type="smallBold" style={styles.setupButtonText}>
                  Go to Settings
                </ThemedText>
              </Pressable>
            </ThemedView>
          ) : null}

          {/* Chat Messages */}
          <FlatList
            ref={listRef}
            data={messages}
            keyExtractor={(item) => item.id}
            style={styles.chatList}
            contentContainerStyle={
              messages.length === 0 ? styles.emptyListContent : styles.listContent
            }
            onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: true })}
            ListEmptyComponent={
              <View style={styles.emptyState}>
                <ThemedText type="smallBold" style={styles.emptyTitle}>
                  Track expenses in natural language
                </ThemedText>
                <ThemedText type="small" themeColor="textSecondary" style={styles.emptySubtitle}>
                  Ask questions or log spending — stored directly on your device in SQLite.
                </ThemedText>
                <View style={styles.suggestionsWrap}>
                  {SUGGESTIONS.map((s) => (
                    <Pressable
                      key={s}
                      disabled={models.length === 0 || sending}
                      style={[
                        styles.suggestionChip,
                        { backgroundColor: theme.backgroundElement },
                        models.length === 0 && styles.disabledChip,
                      ]}
                      onPress={() => handleSend(s)}>
                      <ThemedText type="small">{s}</ThemedText>
                    </Pressable>
                  ))}
                </View>
              </View>
            }
            renderItem={({ item }) => {
              const isUser = item.role === 'user';
              const isError = item.role === 'error';
              return (
                <View
                  style={[
                    styles.bubbleRow,
                    isUser ? styles.bubbleRowUser : styles.bubbleRowAssistant,
                  ]}>
                  <View
                    style={[
                      styles.bubble,
                      isUser
                        ? styles.userBubble
                        : isError
                          ? styles.errorBubble
                          : { backgroundColor: theme.backgroundElement },
                    ]}>
                    <ThemedText
                      type="default"
                      style={
                        isUser
                          ? styles.userBubbleText
                          : isError
                            ? styles.errorText
                            : undefined
                      }>
                      {item.text}
                    </ThemedText>
                    {item.modelLabel ? (
                      <ThemedText type="code" themeColor="textSecondary" style={styles.modelTag}>
                        {item.modelLabel}
                      </ThemedText>
                    ) : null}
                  </View>
                </View>
              );
            }}
            ListFooterComponent={
              sending ? (
                <View style={styles.typingRow}>
                  <ActivityIndicator size="small" color={theme.textSecondary} />
                  <ThemedText type="small" themeColor="textSecondary">
                    Thinking...
                  </ThemedText>
                </View>
              ) : undefined
            }
          />

          {/* Input Bar */}
          <View style={[styles.inputBar, { borderTopColor: theme.backgroundElement }]}>
            <TextInput
              value={input}
              onChangeText={setInput}
              placeholder={
                models.length > 0
                  ? 'e.g. Spent $18 on dinner or How much this week?'
                  : 'Save an API key in Settings first...'
              }
              placeholderTextColor={theme.textSecondary}
              editable={models.length > 0 && !sending}
              multiline
              onSubmitEditing={() => {
                if (Platform.OS === 'web') handleSend();
              }}
              style={[
                styles.chatInput,
                {
                  color: theme.text,
                  backgroundColor: theme.backgroundElement,
                },
              ]}
            />
            <Pressable
              disabled={!input.trim() || sending || models.length === 0}
              style={[
                styles.sendButton,
                (!input.trim() || sending || models.length === 0) && styles.disabledButton,
              ]}
              onPress={() => handleSend()}>
              <ThemedText type="smallBold" style={styles.sendButtonText}>
                Send
              </ThemedText>
            </Pressable>
          </View>
        </KeyboardAvoidingView>

        {/* Model Selector Modal */}
        <Modal
          visible={pickerOpen}
          transparent
          animationType="fade"
          onRequestClose={() => setPickerOpen(false)}>
          <Pressable style={styles.modalBackdrop} onPress={() => setPickerOpen(false)}>
            <ThemedView
              type="backgroundElement"
              style={styles.modalSheet}
              onStartShouldSetResponder={() => true}>
              <ThemedText type="smallBold" style={styles.modalTitle}>
                Select LLM Model
              </ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                Only models for providers with saved API keys are shown.
              </ThemedText>

              <ScrollView style={styles.modelScroll} contentContainerStyle={styles.modelList}>
                {models.map((item) => {
                  const isSelected =
                    item.provider === selectedProvider && item.model === selectedModel;
                  return (
                    <Pressable
                      key={`${item.provider}:${item.model}`}
                      style={[
                        styles.modelOption,
                        {
                          backgroundColor: isSelected
                            ? 'rgba(37, 99, 235, 0.16)'
                            : theme.background,
                          borderColor: isSelected ? '#2563eb' : theme.backgroundSelected,
                        },
                      ]}
                      onPress={() => handleSelectModel(item)}>
                      <View style={styles.modelOptionText}>
                        <ThemedText type="smallBold">{item.label}</ThemedText>
                        <ThemedText type="small" themeColor="textSecondary">
                          {item.provider_label} ({item.model})
                        </ThemedText>
                      </View>
                      {isSelected ? (
                        <ThemedText type="smallBold" style={styles.activeTag}>
                          Active
                        </ThemedText>
                      ) : null}
                    </Pressable>
                  );
                })}
              </ScrollView>
            </ThemedView>
          </Pressable>
        </Modal>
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
    paddingTop: Platform.OS === 'web' ? 68 : 0,
    paddingBottom: Platform.OS === 'web' ? 0 : BottomTabInset,
  },
  keyboardView: {
    flex: 1,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    gap: Spacing.two,
  },
  titleBlock: {
    gap: 2,
  },
  headerTitle: {
    fontSize: 18,
  },
  topActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    flexShrink: 1,
  },
  modelButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.one,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    borderRadius: Spacing.three,
    maxWidth: 230,
  },
  modelButtonText: {
    flexShrink: 1,
  },
  newChatButton: {
    paddingHorizontal: Spacing.two + 4,
    paddingVertical: Spacing.two,
    borderRadius: Spacing.three,
  },
  noticeCard: {
    marginHorizontal: Spacing.three,
    marginBottom: Spacing.two,
    padding: Spacing.three,
    borderRadius: Spacing.three,
    gap: Spacing.two,
  },
  setupButton: {
    alignSelf: 'flex-start',
    backgroundColor: '#2563eb',
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    borderRadius: Spacing.two,
  },
  setupButtonText: {
    color: '#ffffff',
  },
  chatList: {
    flex: 1,
  },
  listContent: {
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    gap: Spacing.two,
  },
  emptyListContent: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: Spacing.three,
  },
  emptyState: {
    alignItems: 'center',
    gap: Spacing.two,
  },
  emptyTitle: {
    fontSize: 18,
    textAlign: 'center',
  },
  emptySubtitle: {
    textAlign: 'center',
    maxWidth: 360,
  },
  suggestionsWrap: {
    marginTop: Spacing.two,
    gap: Spacing.two,
    width: '100%',
    maxWidth: 420,
  },
  suggestionChip: {
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two + 2,
    borderRadius: Spacing.three,
    alignItems: 'center',
  },
  disabledChip: {
    opacity: 0.5,
  },
  bubbleRow: {
    flexDirection: 'row',
  },
  bubbleRowUser: {
    justifyContent: 'flex-end',
  },
  bubbleRowAssistant: {
    justifyContent: 'flex-start',
  },
  bubble: {
    maxWidth: '85%',
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two + 2,
    borderRadius: Spacing.three,
    gap: 4,
  },
  userBubble: {
    backgroundColor: '#2563eb',
  },
  userBubbleText: {
    color: '#ffffff',
  },
  errorBubble: {
    backgroundColor: 'rgba(239, 68, 68, 0.14)',
  },
  errorText: {
    color: '#ef4444',
  },
  modelTag: {
    marginTop: 2,
  },
  typingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    paddingVertical: Spacing.two,
  },
  inputBar: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: Spacing.two,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    borderTopWidth: 1,
  },
  chatInput: {
    flex: 1,
    borderRadius: Spacing.three,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two + 2,
    fontSize: 15,
    maxHeight: 110,
  },
  sendButton: {
    backgroundColor: '#2563eb',
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two + 4,
    borderRadius: Spacing.three,
    justifyContent: 'center',
    alignItems: 'center',
  },
  sendButtonText: {
    color: '#ffffff',
  },
  disabledButton: {
    opacity: 0.45,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: Spacing.three,
  },
  modalSheet: {
    width: '100%',
    maxWidth: 420,
    maxHeight: '75%',
    borderRadius: Spacing.four,
    padding: Spacing.four,
    gap: Spacing.two,
  },
  modalTitle: {
    fontSize: 18,
  },
  modelScroll: {
    marginTop: Spacing.two,
  },
  modelList: {
    gap: Spacing.two,
  },
  modelOptionText: {
    flex: 1,
    paddingRight: Spacing.two,
  },
  modelOption: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: Spacing.three,
    borderRadius: Spacing.three,
    borderWidth: 1,
  },
  activeTag: {
    color: '#2563eb',
  },
});
