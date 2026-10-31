(function() {
  'use strict';

  var imgbb = {
    url: '',
    key: '',
    configured: function() {
      return !!this.url && !!this.key;
    },
    configure: function(url, key) {
      this.url = String(url || '').trim();
      this.key = String(key || '').trim();
    },
    upload: function(file) {
      if (!this.configured()) {
        return Promise.reject(new Error('Загрузка картинок не настроена: укажите URL и ключ API в настройках системы'));
      }
      if (!file || !(file instanceof File)) {
        return Promise.reject(new Error('Нет файла для загрузки'));
      }
      var form = new FormData();
      form.append('key', this.key);
      form.append('image', file);
      return this._post(form).then(function(j) {
        if (!j || !j.url) {
          throw new Error('Некорректный ответ сервера загрузки');
        }
        return {
          url: j.url,
          deleteUrl: j.deleteUrl || '',
          size: j.size || 0,
          name: j.name || file.name
        };
      });
    },
    uploadFromUrl: function(imageUrl, name) {
      if (!this.configured()) {
        return Promise.reject(new Error('ImgBB не настроен: укажите URL и ключ API в настройках системы'));
      }
      var token = sessionStorage.getItem('authToken');
      var headers = {};
      if (token) headers['X-Auth-Token'] = token;
      return fetch(imageUrl, { headers: headers }).then(function(r) {
        if (!r.ok) throw new Error('Не удалось скачать картинку (' + r.status + ')');
        return r.blob();
      }).then(function(blob) {
        var file = new File([blob], name || 'image.jpg', { type: blob.type || 'image/jpeg' });
        var form = new FormData();
        form.append('key', this.key);
        form.append('image', file);
        return this._post(form).then(function(j) {
          if (!j || !j.url) {
            throw new Error('Некорректный ответ сервера загрузки');
          }
          return {
            url: j.url,
            deleteUrl: j.deleteUrl || '',
            size: j.size || 0,
            name: j.name || name
          };
        }.bind(this));
      }.bind(this));
    },
    _post: function(form) {
      var token = sessionStorage.getItem('authToken');
      var headers = {};
      if (token) headers['X-Auth-Token'] = token;
      return fetch('/api/feedback/imgbb-upload', { method: 'POST', headers: headers, body: form }).then(function(r) {
        if (!r.ok) {
          return r.json().then(function(j) { throw new Error((j && j.error) || 'ImgBB загрузка не удалась (' + r.status + ')'); }).catch(function() { throw new Error('ImgBB загрузка не удалась (' + r.status + ')'); });
        }
        return r.json();
      });
    }
  };

  window.WhatIDoImgBB = imgbb;
})();
