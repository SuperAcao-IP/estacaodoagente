# Estação do Agente · site HTML estático
# Mesmo padrão do frontend Angular (ASP.NET Zero): nginx-unprivileged, nginx.conf
# completo e headers de segurança em arquivo separado.
FROM nginxinc/nginx-unprivileged:alpine

USER root

# Configuração: pertence ao root, somente leitura para o nginx.
COPY --chown=root:root --chmod=444 nginx.conf                  /etc/nginx/nginx.conf
COPY --chown=root:root --chmod=444 nginx-security-headers.conf /etc/nginx/security-headers.conf

# Conteúdo do site. A pasta ferramentas/ (geração a partir do Figma) fica de fora.
COPY --chown=root:root index.html painel.html /usr/share/nginx/html/
COPY --chown=root:root css/   /usr/share/nginx/html/css/
COPY --chown=root:root dados/ /usr/share/nginx/html/dados/
COPY --chown=root:root img/   /usr/share/nginx/html/img/
COPY --chown=root:root js/    /usr/share/nginx/html/js/

RUN chmod -R a=rX /usr/share/nginx/html \
 && mkdir -p /etc/nginx/certs \
 && chmod 755 /etc/nginx/certs

# Processo non-root, como na imagem base.
USER 101

EXPOSE 8443

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["sh","-c","wget -q -O /dev/null --no-check-certificate https://127.0.0.1:8443/healthz || exit 1"]
