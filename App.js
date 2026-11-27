import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
} from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import * as FileSystem from 'expo-file-system/legacy';
import * as Speech from 'expo-speech';
import * as DocumentPicker from 'expo-document-picker';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ExpoSpeechRecognitionModule, useSpeechRecognitionEvent } from 'expo-speech-recognition';
import { initLlama } from 'llama.rn';

const MODEL_URL = 'https://huggingface.co/bartowski/Llama-3.2-1B-Instruct-GGUF/resolve/main/Llama-3.2-1B-Instruct-Q4_K_M.gguf';
const MODEL_PATH = `${FileSystem.documentDirectory}modelo.gguf`;

const GROQ_API_KEY = 'SUA_CHAVE_GROQ_AQUI';

function OrionApp() {
  const insets = useSafeAreaInsets();
  const [context, setContext] = useState(null);
  const [status, setStatus] = useState('Verificando modelo...');
  const [ouvindo, setOuvindo] = useState(false);
  const [processando, setProcessando] = useState(false);

  const [chatId, setChatId] = useState('chat_padrao');
  const [historico, setHistorico] = useState([]);
  const [listaConversas, setListaConversas] = useState(['chat_padrao']);
  const [mostrarMenu, setMostrarMenu] = useState(false);
  const [mostrarConfig, setMostrarConfig] = useState(false);

  const [falarResposta, setFalarResposta] = useState(true);
  const [velocidadeVoz, setVelocidadeVoz] = useState(1.1);

  const [mensagem, setMensagem] = useState('');
  const [arquivoAnexado, setArquivoAnexado] = useState(null);

  const flatListRef = useRef(null);

  useSpeechRecognitionEvent('result', (event) => {
    if (event.isFinal && event.results[0]?.transcript) {
      processarComando(event.results[0].transcript);
    }
  });

  useSpeechRecognitionEvent('end', () => setOuvindo(false));

  useSpeechRecognitionEvent('error', (e) => {
    setOuvindo(false);
    setStatus(`Erro de voz: ${e.message}`);
  });

  useEffect(() => {
    prepararIA();
    carregarListaChats();
  }, []);

  useEffect(() => {
    carregarConversaAtual();
  }, [chatId]);

  async function prepararIA() {
    try {
      const info = await FileSystem.getInfoAsync(MODEL_PATH);
      if (!info.exists || info.size < 100000000) {
        if (info.exists) {
          await FileSystem.deleteAsync(MODEL_PATH, { idempotent: true });
        }
        setStatus('Iniciando download (use Wi-Fi)...');

        const downloadResumable = FileSystem.createDownloadResumable(
          MODEL_URL,
          MODEL_PATH,
          {},
          (progress) => {
            if (progress.totalBytesExpectedToWrite > 0) {
              const pct = Math.round(
                (progress.totalBytesWritten / progress.totalBytesExpectedToWrite) * 100
              );
              setStatus(`Baixando cérebro offline: ${pct}%`);
            }
          }
        );

        await downloadResumable.downloadAsync();
      }

      setStatus('Carregando na memória RAM...');
      const llamaContext = await initLlama({
        model: MODEL_PATH,
        use_mlock: false,
        n_ctx: 1024,
        n_threads: 4,
      });
      setContext(llamaContext);
      setStatus('Orion Pronto');
    } catch (err) {
      setStatus(`Erro: ${err.message}`);
    }
  }

  async function anexarArquivo() {
    try {
      const res = await DocumentPicker.getDocumentAsync({ type: '*/*' });
      if (!res.canceled && res.assets && res.assets[0]) {
        const asset = res.assets[0];
        let conteudoTexto = '';

        if (
          asset.mimeType?.includes('text') ||
          asset.name.match(/\.(txt|md|json|csv|js|py|html)$/i)
        ) {
          try {
            const raw = await FileSystem.readAsStringAsync(asset.uri);
            conteudoTexto = raw.slice(0, 3000);
          } catch {}
        }

        setArquivoAnexado({
          name: asset.name,
          conteudo: conteudoTexto,
        });
        setStatus(`Anexado: ${asset.name}`);
      }
    } catch {
      setStatus('Erro ao carregar arquivo.');
    }
  }

  async function carregarListaChats() {
    const list = await AsyncStorage.getItem('lista_chats');
    if (list) setListaConversas(JSON.parse(list));
  }

  async function novaConversa() {
    const novoId = `chat_${Date.now()}`;
    const novaLista = [novoId, ...listaConversas];
    setListaConversas(novaLista);
    await AsyncStorage.setItem('lista_chats', JSON.stringify(novaLista));
    setChatId(novoId);
    setHistorico([]);
    setMostrarMenu(false);
    setStatus('Nova conversa iniciada');
  }

  async function carregarConversaAtual() {
    const dados = await AsyncStorage.getItem(chatId);
    setHistorico(dados ? JSON.parse(dados) : []);
  }

  async function salvarConversa(novoHistorico) {
    setHistorico(novoHistorico);
    await AsyncStorage.setItem(chatId, JSON.stringify(novoHistorico));
  }

  async function limparConversaAtual() {
    setHistorico([]);
    await AsyncStorage.removeItem(chatId);
    setMostrarConfig(false);
    setStatus('Memória desta conversa limpa');
  }

  async function enviarTexto() {
    if (!mensagem.trim() && !arquivoAnexado) return;
    const texto = mensagem;
    setMensagem('');
    await processarComando(texto);
  }

  async function processarComando(textoUsuario) {
    setOuvindo(false);
    setProcessando(true);
    setStatus('Pensando...');

    let textoVisivel = textoUsuario;
    let promptParaIA = textoUsuario;

    if (arquivoAnexado) {
      textoVisivel = `📎 ${arquivoAnexado.name}\n${textoUsuario}`;
      promptParaIA = arquivoAnexado.conteudo
        ? `Analise o conteúdo do arquivo "${arquivoAnexado.name}":\n\n${arquivoAnexado.conteudo}\n\nPergunta do usuário: ${textoUsuario}`
        : `O usuário enviou o arquivo "${arquivoAnexado.name}". Pedido: ${textoUsuario}`;
      setArquivoAnexado(null);
    }

    const novoHistorico = [
      ...historico,
      { id: Date.now().toString(), sender: 'user', text: textoVisivel },
    ];
    await salvarConversa(novoHistorico);

    let respostaIA = '';
    let modo = 'Offline (Local)';

    if (GROQ_API_KEY && GROQ_API_KEY !== 'SUA_CHAVE_GROQ_AQUI') {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 6000);

        const mensagensAPI = [
          {
            role: 'system',
            content: 'Você é o Orion. Responda em português de forma clara, direta e útil.',
          },
          ...historico.slice(-6).map((h) => ({
            role: h.sender === 'user' ? 'user' : 'assistant',
            content: h.text,
          })),
          { role: 'user', content: promptParaIA },
        ];

        const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${GROQ_API_KEY}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: 'llama-3.3-70b-versatile',
            messages: mensagensAPI,
            max_tokens: 300,
          }),
          signal: controller.signal,
        });

        clearTimeout(timeout);
        if (res.ok) {
          const data = await res.json();
          respostaIA = data.choices?.[0]?.message?.content?.trim() || '';
          if (respostaIA) modo = 'Online (Nuvem)';
        }
      } catch {
        modo = 'Offline (Local)';
      }
    }

    if (!respostaIA && context) {
      modo = 'Offline (Local)';
      const ultimasMensagens = novoHistorico
        .slice(-4)
        .map((h, idx, arr) => {
          const conteudo = idx === arr.length - 1 ? promptParaIA : h.text;
          return `<|start_header_id|>${h.sender === 'user' ? 'user' : 'assistant'}<|end_header_id|>\n${conteudo}<|eot_id|>`;
        })
        .join('\n');

      const promptFinal = `<|begin_of_text|><|start_header_id|>system<|end_header_id|>\nResponda de forma curta e direta em português.<|eot_id|>\n${ultimasMensagens}\n<|start_header_id|>assistant<|end_header_id|>\n`;

      const res = await context.completion({
        prompt: promptFinal,
        n_predict: 150,
        stop: ['<|eot_id|>'],
      });
      respostaIA = res.text.trim();
    }

    if (!respostaIA) {
      respostaIA = 'Aguarde o download e carregamento do modelo offline terminar.';
    }

    const historicoCompleto = [
      ...novoHistorico,
      { id: (Date.now() + 1).toString(), sender: 'orion', text: respostaIA },
    ];
    await salvarConversa(historicoCompleto);
    setProcessando(false);
    setStatus(`Orion • ${modo}`);

    if (falarResposta) {
      Speech.stop();
      Speech.speak(respostaIA, { language: 'pt-BR', rate: velocidadeVoz });
    }
  }

  async function iniciarEscuta() {
    if (!context) return;
    const perm = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
    if (!perm.granted) {
      setStatus('Permissão de microfone negada.');
      return;
    }
    Speech.stop();
    setOuvindo(true);
    setStatus('Ouvindo...');
    ExpoSpeechRecognitionModule.start({
      lang: 'pt-BR',
      interimResults: false,
      requiresOnDeviceRecognition: true,
    });
  }

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      style={[styles.container, { paddingTop: insets.top }]}
    >
      <View style={styles.header}>
        <TouchableOpacity onPress={() => { setMostrarMenu(!mostrarMenu); setMostrarConfig(false); }}>
          <Text style={styles.headerIcon}>☰</Text>
        </TouchableOpacity>
        <Text style={styles.headerTitle} numberOfLines={1}>{status}</Text>
        <TouchableOpacity onPress={() => { setMostrarConfig(!mostrarConfig); setMostrarMenu(false); }}>
          <Text style={styles.headerIcon}>⚙️</Text>
        </TouchableOpacity>
      </View>

      {mostrarMenu && (
        <View style={[styles.drawer, { top: 60 + insets.top }]}>
          <TouchableOpacity style={styles.btnNovoChat} onPress={novaConversa}>
            <Text style={styles.btnNovoChatTexto}>+ Nova Conversa</Text>
          </TouchableOpacity>
          <ScrollView>
            {listaConversas.map((id, index) => (
              <TouchableOpacity
                key={id}
                style={[styles.itemChat, chatId === id && styles.itemChatAtivo]}
                onPress={() => {
                  setChatId(id);
                  setMostrarMenu(false);
                }}
              >
                <Text style={styles.itemChatTexto}>
                  💬 {id === 'chat_padrao' ? 'Conversa Principal' : `Conversa #${listaConversas.length - index}`}
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </View>
      )}

      {mostrarConfig && (
        <View style={[styles.configModal, { top: 60 + insets.top }]}>
          <Text style={styles.configTitulo}>Configurações do Orion</Text>
          <Text style={styles.configTexto}>Cérebro Local: Llama 3.2 1B (~800 MB)</Text>

          <TouchableOpacity
            style={styles.opcaoConfig}
            onPress={() => setFalarResposta(!falarResposta)}
          >
            <Text style={styles.configTexto}>
              Resposta por Voz: {falarResposta ? 'ATIVADA 🔊' : 'MUDO 🔇'}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.opcaoConfig}
            onPress={() => setVelocidadeVoz(velocidadeVoz === 1.1 ? 1.4 : 1.1)}
          >
            <Text style={styles.configTexto}>
              Velocidade da Fala: {velocidadeVoz === 1.1 ? 'Normal' : 'Rápida'}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity style={styles.btnLimpar} onPress={limparConversaAtual}>
            <Text style={styles.btnFecharTexto}>Limpar Memória deste Chat</Text>
          </TouchableOpacity>

          <TouchableOpacity style={styles.btnFechar} onPress={() => setMostrarConfig(false)}>
            <Text style={styles.btnFecharTexto}>Fechar</Text>
          </TouchableOpacity>
        </View>
      )}

      {(!context || processando) && (
        <View style={styles.loadingBar}>
          <ActivityIndicator size="small" color="#00ffcc" />
          <Text style={styles.loadingText}>
            {!context ? status : 'Gerando resposta...'}
          </Text>
        </View>
      )}

      {historico.length === 0 ? (
        <View style={styles.telaVazia}>
          <Text style={styles.telaVaziaTitulo}>Orion Assistente</Text>
          <Text style={styles.telaVaziaSub}>
            Fale no microfone, digite sua dúvida ou anexe um arquivo no botão +.
          </Text>
        </View>
      ) : (
        <FlatList
          ref={flatListRef}
          data={historico}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.listaMensagens}
          onContentSizeChange={() => flatListRef.current?.scrollToEnd({ animated: true })}
          renderItem={({ item }) => (
            <View
              style={[
                styles.balao,
                item.sender === 'user' ? styles.balaoUsuario : styles.balaoOrion,
              ]}
            >
              <Text style={styles.balaoTexto}>{item.text}</Text>
            </View>
          )}
        />
      )}

      {arquivoAnexado && (
        <View style={styles.containerAnexo}>
          <Text style={styles.textoAnexo} numberOfLines={1}>
            📎 {arquivoAnexado.name}
          </Text>
          <TouchableOpacity onPress={() => setArquivoAnexado(null)}>
            <Text style={{ color: '#ff4444', fontWeight: 'bold', marginLeft: 10 }}>X</Text>
          </TouchableOpacity>
        </View>
      )}

      <View style={[styles.inputArea, { paddingBottom: Math.max(insets.bottom, 12) + 8 }]}>
        <TouchableOpacity style={styles.btnIcon} onPress={anexarArquivo}>
          <Text style={styles.btnIconTexto}>+</Text>
        </TouchableOpacity>

        <TextInput
          style={styles.input}
          placeholder="Digite sua mensagem..."
          placeholderTextColor="#777"
          value={mensagem}
          onChangeText={setMensagem}
          onSubmitEditing={enviarTexto}
        />

        {mensagem.trim() || arquivoAnexado ? (
          <TouchableOpacity style={styles.btnEnviar} onPress={enviarTexto}>
            <Text style={styles.btnEnviarTexto}>➤</Text>
          </TouchableOpacity>
        ) : (
          <TouchableOpacity
            style={[styles.btnVoz, ouvindo && styles.btnVozOuvindo]}
            onPress={iniciarEscuta}
          >
            <Text style={styles.btnVozTexto}>{ouvindo ? '⏹️' : '🎙️'}</Text>
          </TouchableOpacity>
        )}
      </View>
    </KeyboardAvoidingView>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <OrionApp />
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#111111' },
  header: {
    height: 60,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    borderBottomWidth: 1,
    borderColor: '#222',
  },
  headerIcon: { color: '#00ffcc', fontSize: 24 },
  headerTitle: { color: '#00ffcc', fontSize: 13, fontWeight: 'bold', maxWidth: '75%' },
  drawer: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: '#141414',
    zIndex: 20,
    padding: 16,
  },
  btnNovoChat: {
    backgroundColor: '#00ffcc',
    padding: 15,
    borderRadius: 12,
    alignItems: 'center',
    marginBottom: 15,
  },
  btnNovoChatTexto: { color: '#000', fontWeight: 'bold', fontSize: 16 },
  itemChat: {
    padding: 15,
    borderRadius: 10,
    marginBottom: 8,
    backgroundColor: '#1f1f1f',
  },
  itemChatAtivo: {
    backgroundColor: '#00ffcc22',
    borderWidth: 1,
    borderColor: '#00ffcc',
  },
  itemChatTexto: { color: '#fff', fontSize: 15 },
  configModal: {
    position: 'absolute',
    right: 15,
    left: 15,
    backgroundColor: '#1e1e1e',
    padding: 20,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#333',
    zIndex: 21,
  },
  configTitulo: { color: '#00ffcc', fontSize: 18, fontWeight: 'bold', marginBottom: 12 },
  configTexto: { color: '#eee', fontSize: 15, marginBottom: 8 },
  opcaoConfig: {
    backgroundColor: '#2a2a2a',
    padding: 12,
    borderRadius: 8,
    marginTop: 8,
  },
  btnLimpar: {
    backgroundColor: '#552222',
    padding: 12,
    borderRadius: 8,
    alignItems: 'center',
    marginTop: 15,
  },
  btnFechar: {
    backgroundColor: '#333',
    padding: 12,
    borderRadius: 8,
    alignItems: 'center',
    marginTop: 10,
  },
  btnFecharTexto: { color: '#fff', fontWeight: 'bold' },
  loadingBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    backgroundColor: '#181818',
  },
  loadingText: { color: '#00ffcc', marginLeft: 8, fontSize: 13 },
  telaVazia: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 30,
  },
  telaVaziaTitulo: {
    color: '#00ffcc',
    fontSize: 24,
    fontWeight: 'bold',
    marginBottom: 10,
  },
  telaVaziaSub: {
    color: '#aaa',
    fontSize: 16,
    textAlign: 'center',
    lineHeight: 24,
  },
  listaMensagens: { padding: 15, paddingBottom: 20 },
  balao: { padding: 14, borderRadius: 16, marginBottom: 10, maxWidth: '82%' },
  balaoUsuario: {
    backgroundColor: '#00ffcc25',
    borderWidth: 1,
    borderColor: '#00ffcc55',
    alignSelf: 'flex-end',
    borderBottomRightRadius: 2,
  },
  balaoOrion: {
    backgroundColor: '#1e1e1e',
    alignSelf: 'flex-start',
    borderBottomLeftRadius: 2,
  },
  balaoTexto: { color: '#fff', fontSize: 16, lineHeight: 22 },
  containerAnexo: {
    flexDirection: 'row',
    backgroundColor: '#222',
    padding: 10,
    marginHorizontal: 15,
    marginBottom: 5,
    borderRadius: 8,
    alignItems: 'center',
  },
  textoAnexo: { color: '#00ffcc', flex: 1, fontSize: 14 },
  inputArea: {
    flexDirection: 'row',
    paddingTop: 12,
    paddingHorizontal: 12,
    alignItems: 'center',
    borderTopWidth: 1,
    borderColor: '#222',
    backgroundColor: '#111111',
  },
  input: {
    flex: 1,
    backgroundColor: '#1c1c1c',
    color: '#fff',
    borderRadius: 25,
    paddingHorizontal: 16,
    height: 46,
    marginRight: 8,
    fontSize: 15,
  },
  btnIcon: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: '#1c1c1c',
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 8,
  },
  btnIconTexto: { color: '#00ffcc', fontSize: 24, fontWeight: 'bold' },
  btnEnviar: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: '#00ffcc',
    justifyContent: 'center',
    alignItems: 'center',
  },
  btnEnviarTexto: { color: '#000', fontSize: 18, fontWeight: 'bold' },
  btnVoz: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: '#00ffcc',
    justifyContent: 'center',
    alignItems: 'center',
  },
  btnVozOuvindo: { backgroundColor: '#ff3333' },
  btnVozTexto: { fontSize: 20 },
});
